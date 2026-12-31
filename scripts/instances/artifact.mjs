import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildEnvironment } from '../release/buildEnvironment.mjs';
import { featureFlagVars } from '../config/featureFlags.mjs';
import { checkCompiledAssets } from '../sites/profileAssets.mjs';
import { buildMetadata, loadSiteProfile, profileWorkerVars } from '../sites/loadProfile.mjs';
import { assertSiteDocument, siteDocuments } from './siteDocument.mjs';
import { parseInstanceArguments } from './instanceConfig.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const marker = 'client/cadrora-release.json';
const configFile = 'cadrora/wrangler.json';
const receipt = (root, target) => join(root, '.artifacts', 'instances', target.instance, 'artifact.json');

async function checkLayout(root) {
  for (const path of ['dist', 'dist/client', 'dist/cadrora']) {
    if (!(await lstat(join(root, path))).isDirectory()) throw new Error('Unexpected release output directory or symbolic link.');
  }
  for (const path of [configFile, 'cadrora/index.js', marker]) {
    try {
      if (!(await lstat(join(root, 'dist', path))).isFile()) throw new Error('Unexpected release output file or symbolic link.');
    } catch (error) {
      if (path !== marker || error.code !== 'ENOENT') throw error;
    }
  }
}

async function treeDigest(root, release) {
  const documents = siteDocuments(release);
  const tree = createHash('sha256');
  async function digest(path) {
    const entries = await readdir(join(root, 'dist', path), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const name = path + '/' + entry.name;
      if (entry.isSymbolicLink() || /^(?:\.env|\.dev\.vars)(?:\.|$)/iu.test(entry.name)) {
        throw new Error('Private file or symbolic link in the release output.');
      }
      if (entry.isDirectory()) await digest(name);
      else if (!entry.isFile()) throw new Error('Unexpected file in the release output.');
      else if (name !== marker) {
        const bytes = await readFile(join(root, 'dist', name));
        if (documents.has(name)) {
          assertSiteDocument(bytes.toString('utf8'), release, ...documents.get(name));
          documents.delete(name);
        }
        tree.update(JSON.stringify([name, hash(bytes)]));
      }
    }
  }
  await digest('client');
  await digest('cadrora');
  if (documents.size) throw new Error('Missing localized release HTML: ' + documents.keys().next().value);
  return tree.digest('hex');
}

function buildId(root, environment) {
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true, env: buildEnvironment(environment) });
  const commit = git.status === 0 ? git.stdout.trim() : null;
  if (environment.GITHUB_ACTIONS === 'true' && (!/^[a-f0-9]{40}$/u.test(commit) || environment.GITHUB_SHA !== commit)) {
    throw new Error('Release commit does not match the checked-out revision.');
  }
  if (environment.GITHUB_ACTIONS === 'true' && ![environment.GITHUB_RUN_ID, environment.GITHUB_RUN_ATTEMPT]
    .every((value) => /^[1-9][0-9]*$/u.test(value))) {
    throw new Error('A GitHub release requires a run ID and attempt.');
  }
  return { commit, run: environment.GITHUB_RUN_ID || null, attempt: environment.GITHUB_RUN_ATTEMPT || null };
}

async function describe(root, target, site, faces, environment) {
  if (target.profile !== undefined && target.profile !== site.id) throw new Error('Wrong release profile for this target.');
  checkCompiledAssets(site, join(root, 'dist/client'));
  const release = {
    schemaVersion: 2, hostname: target.hostname, instance: target.instance, profile: site.id,
    siteName: site.name, language: site.defaultLanguage ?? 'fr', heroImageUrl: site.heroImageUrl, icon: site.document.icon ?? null,
    themeColor: site.document.themeColor, shareImage: buildMetadata(site, target.hostname).shareImage,
    faces, ...buildId(root, environment),
  };
  release.digest = await treeDigest(root, release);
  return { ...release, id: hash(JSON.stringify(release)).slice(0, 32) };
}

function publicMarker(release) {
  return JSON.stringify({ release: release.id }) + '\n';
}

export async function prepareArtifact(root, target, site, faces, environment = process.env) {
  await checkLayout(root);
  const path = join(root, 'dist', configFile);
  const config = JSON.parse(await readFile(path, 'utf8'));
  if (config.main !== 'index.js' || config.no_bundle !== true || config.assets?.directory !== '../client') {
    throw new Error('The Vite Worker output format changed. Review the deployment configuration.');
  }
  if (config.vars?.SITE_HERO_IMAGE_URL !== site.heroImageUrl
    || (config.vars.CADRORA_SITE_ID !== undefined && config.vars.CADRORA_SITE_ID !== site.id)) {
    throw new Error('The compiled Worker belongs to a different site profile or Home photo.');
  }
  // Never infer a live owner's identity from an untouched migration row.
  delete config.vars.CADRORA_LOCAL_PREVIEW;
  // Vite preview and production must use the same public profile and flags.
  config.vars = featureFlagVars({ ...config.vars, ...profileWorkerVars(site),
    CADRORA_SITE_ID: site.id, SITE_ORIGIN: 'https://' + target.hostname, DEMO_SHOWCASE_ENABLED: 'false' }, environment);
  if (!faces) {
    config.r2_buckets = config.r2_buckets.filter((binding) => binding.binding !== 'MODELS_BUCKET');
    delete config.vectorize;
  }
  await writeFile(path, JSON.stringify(config, null, 2) + '\n');
  const release = await describe(root, target, site, faces, environment);
  await writeFile(join(root, 'dist', marker), publicMarker(release));
  await mkdir(join(root, '.artifacts', 'instances', target.instance), { recursive: true });
  await writeFile(receipt(root, target), JSON.stringify(release, null, 2) + '\n');
  return release;
}

export async function verifyArtifact(root, target, site, faces, environment = process.env) {
  await checkLayout(root);
  const expected = JSON.parse(await readFile(receipt(root, target), 'utf8'));
  const release = await describe(root, target, site, faces, environment);
  if ((environment.GITHUB_ACTIONS === 'true' && release.id !== environment.CADRORA_VERIFIED_ARTIFACT)
    || JSON.stringify(expected) !== JSON.stringify(release)
    || await readFile(join(root, 'dist', marker), 'utf8') !== publicMarker(release)) {
    throw new Error('Release artifact or target changed after verification. Rebuild and rerun the checks.');
  }
  return release;
}

export async function applyBuiltWorker(root, config, projectRootFromConfig) {
  const built = JSON.parse(await readFile(join(root, 'dist', configFile), 'utf8'));
  const vars = { ...config.vars };
  delete vars.CADRORA_RESOURCE_ID;
  delete vars.CADRORA_MODEL_SET;
  if (built.main !== 'index.js' || built.no_bundle !== true || built.assets?.directory !== '../client'
    || config.assets?.directory !== projectRootFromConfig + '/dist/client'
    || Object.keys(vars).some((key) => vars[key] !== built.vars[key])
    || Boolean(built.vectorize?.length) !== Boolean(config.vectorize?.length)) {
    throw new Error('Published Worker configuration differs from the preview.');
  }
  config.main = projectRootFromConfig + '/dist/cadrora/index.js';
  config.no_bundle = true;
  config.rules = built.rules;
}

if (import.meta.main) {
  const target = parseInstanceArguments(['--instance', process.env.CADRORA_INSTANCE, '--hostname', process.env.CADRORA_HOSTNAME, '--confirm']);
  const site = loadSiteProfile(process.env.CADRORA_SITE);
  const release = await prepareArtifact(process.cwd(), target, site, process.env.CADRORA_FACE_SEARCH !== 'false');
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'id=' + release.id + '\n');
  process.stdout.write('Prepared ' + release.instance + ' at ' + release.commit + ' with SHA-256 ' + release.digest + '\n');
}
