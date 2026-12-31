import { spawnSync } from 'node:child_process';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertClientDirectory,
  assertSiteTarget,
  initialSettingsSql,
  instanceResourceNames,
  instanceUsage,
  instanceWranglerConfig,
  parseInstanceArguments,
  pendingIdentity,
  readInitialSettings,
} from './instanceConfig.mjs';
import { listSiteProfiles, loadSiteProfile } from '../sites/loadProfile.mjs';
import { validAdminPair, validateSavedCredentials, validateTurnstileKeys } from '../setup/instancePreflight.mjs';
import { prepareRemoteSecrets } from '../release/remoteConfig.mjs';
import { buildEnvironment } from '../release/buildEnvironment.mjs';
import { checkInstanceUpgrade } from '../release/migrationSafety.mjs';
import { prepareArtifact, applyBuiltWorker, verifyArtifact } from './artifact.mjs';
import { activeVersion, releaseMessage, verifyServing } from './releaseProof.mjs';
import { prepareModels, syncModels } from './modelObjects.mjs';
import { inspectResources, provisionResources } from './resources.mjs';
import { attachHostname, inspectHostname, revalidateHostname } from './domain.mjs';

const wranglerPath = 'node_modules/wrangler/bin/wrangler.js';
const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(scriptDirectory, '..', '..');

function setupProgress(code) {
  if (process.env.CADRORA_SETUP_PROGRESS === '1') process.stdout.write(`CADRORA_PROGRESS:${code}\n`);
}

function run(command, argumentsList, { env = buildEnvironment(process.env), label = command } = {}) {
  const result = spawnSync(command, argumentsList, {
    cwd: workspace, stdio: 'inherit',
    env: { ...env, CI: 'true', NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(label + ' failed with status ' + String(result.status ?? 1) + '.');
}

function wrangler(argumentsList) {
  if (!existsSync(resolve(workspace, wranglerPath))) throw new Error('Wrangler is not installed. Run npm ci first.');
  const env = buildEnvironment(process.env, {
    CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
  });
  run(process.execPath, [wranglerPath, ...argumentsList], { env, label: 'Wrangler' });
}

function parseJson(output, label) {
  try {
    return JSON.parse(output);
  } catch {
    throw new Error(`${label} did not return valid JSON.`);
  }
}

function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}. Configure it before provisioning an instance.`);
  return value;
}

async function ensureCredentials(instanceDirectory, allowCreation) {
  const environmentHash = process.env.ADMIN_SECRET_HASH?.trim();
  const environmentPepper = process.env.AUTH_PEPPER?.trim();
  if (environmentHash || environmentPepper) {
    if (!environmentHash || !environmentPepper) throw new Error('ADMIN_SECRET_HASH and AUTH_PEPPER must be supplied together.');
    if (!validAdminPair(environmentHash, environmentPepper)) {
      throw new Error('Deployment credentials have an invalid format. Restore the matching credential pair outside CI without printing its values.');
    }
    return { adminHash: environmentHash, authPepper: environmentPepper, credentialsPath: null };
  }
  if (process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true') {
    throw new Error('CI deployments require stable ADMIN_SECRET_HASH and AUTH_PEPPER secrets.');
  }
  const credentialsPath = join(instanceDirectory, 'admin-credentials.env');
  if (!existsSync(credentialsPath)) {
    if (!allowCreation) throw new Error('Restore the original administrator credentials before publishing.');
    run(process.execPath, ['scripts/setup/adminCredentials.mjs', '--output', credentialsPath]);
  }
  return { ...validateSavedCredentials(await readFile(credentialsPath, 'utf8')), credentialsPath };
}

const argumentsList = process.argv.slice(2);
if (argumentsList.includes('--help')) {
  process.stdout.write(instanceUsage());
  process.stdout.write('Creates or reuses isolated Cloudflare resources, deploys Cadrora, and attaches the exact hostname.\n');
  process.exit(0);
}

try {
  const siteId = process.env.CADRORA_SITE?.trim() || 'studio';
  const target = { ...parseInstanceArguments(argumentsList), profile: siteId };
  const site = loadSiteProfile(siteId, workspace);
  assertSiteTarget(site, target, process.env.CADRORA_SEED_DEMO?.trim().toLowerCase() === 'true', listSiteProfiles(workspace));
  const declaredSettings = readInitialSettings(site, workspace);
  const accountId = requiredEnvironment('CLOUDFLARE_ACCOUNT_ID');
  const apiToken = requiredEnvironment('CLOUDFLARE_API_TOKEN');
  requiredEnvironment('VITE_TURNSTILE_SITE_KEY');
  const turnstileSecret = requiredEnvironment('TURNSTILE_SECRET_KEY');
  validateTurnstileKeys(process.env);
  const names = instanceResourceNames(target.instance);
  const auth = { accountId, token: apiToken };
  const host = await inspectHostname(auth, target.hostname, names.worker);
  process.stdout.write(`Cloudflare hostname verified: ${host.hostname} (${host.domainId ? 'already attached' : 'free'}).\n`);
  const instanceDirectory = resolve(workspace, '.artifacts', 'instances', target.instance);
  await mkdir(instanceDirectory, { recursive: true });
  const manifestPath = join(instanceDirectory, 'manifest.json');
  const manifest = existsSync(manifestPath) ? parseJson(await readFile(manifestPath, 'utf8'), 'Instance manifest') : undefined;
  const hasCredentials = Boolean(process.env.ADMIN_SECRET_HASH && process.env.AUTH_PEPPER)
    || existsSync(join(instanceDirectory, 'admin-credentials.env'));
  if (manifest && !hasCredentials) throw new Error('Restore the original administrator credentials before publishing.');
  const saved = hasCredentials ? await ensureCredentials(instanceDirectory, false) : undefined;
  const plan = await inspectResources(auth, host, target, {
    manifest, hasCredentials, faceSearch: process.env.CADRORA_FACE_SEARCH || undefined,
    pendingIdentity: manifest?.pending && pendingIdentity(saved, site, declaredSettings, manifest.resourceId),
  });
  if (process.env.GITHUB_ACTIONS === 'true' && plan.fresh && !process.env.CADRORA_FACE_SEARCH) {
    throw new Error('This legacy installation has no Worker to inherit from. Resume the Windows assistant or set CADRORA_FACE_SEARCH=false in the selected GitHub environment before retrying.');
  }
  await checkInstanceUpgrade(auth, plan);
  const credentials = saved ?? await ensureCredentials(instanceDirectory, plan.fresh);

  const buildEnv = buildEnvironment(process.env, { CADRORA_SITE: siteId, CADRORA_HOSTNAME: target.hostname,
    CADRORA_SEED_DEMO: 'false', VITE_APP_NAME: site.name });
  if (process.env.GITHUB_ACTIONS !== 'true') {
    setupProgress('build');
    const npmCli = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    run(process.platform === 'win32' ? process.execPath : 'npm',
      process.platform === 'win32' ? [npmCli, 'run', 'build'] : ['run', 'build'], { env: buildEnv });
    await prepareArtifact(workspace, target, site, plan.faces);
  }
  const release = await verifyArtifact(workspace, target, site, plan.faces);
  const message = releaseMessage(release);
  const baseConfig = JSON.parse(await readFile(resolve(workspace, 'wrangler.jsonc'), 'utf8'));
  assertClientDirectory(baseConfig);
  if (plan.faces) setupProgress('models');
  const prepared = await prepareModels(auth, plan, () => run(process.execPath, ['scripts/models/download.mjs'], { env: buildEnv }));
  await revalidateHostname(auth, host);
  if (plan.fresh && !(await inspectResources(auth, host, target, { faceSearch: String(plan.faces) })).fresh) {
    throw new Error('Instance resources changed during the build. Review the new inventory.');
  }
  process.stdout.write(`Provisioning isolated instance ${target.instance} for ${target.hostname}.\n`);
  setupProgress('resources');
  const resources = await provisionResources(auth, host, target, plan, process.env.CADRORA_D1_LOCATION?.trim());
  const record = async (pending) => writeFile(manifestPath, JSON.stringify({
    createdBy: 'scripts/instances/deploy.mjs', resources: names, pending, ...target,
    accountId, resourceId: resources.resourceId, databaseId: resources.databaseId, mediaBucketId: resources.mediaBucketId,
    faces: resources.faces, modelsBucketId: resources.modelsBucketId, indexCreated: resources.indexCreated,
    ...(pending ? { pendingIdentity: pendingIdentity(credentials, site, declaredSettings, resources.resourceId) }
      : { deployedAt: new Date().toISOString() }),
  }, null, 2) + '\n', 'utf8');
  if (!resources.workerExists) await record(true);
  const revalidate = async () => {
    const current = await verifyArtifact(workspace, target, site, plan.faces);
    if (current.id !== release.id) throw new Error('The artifact changed during deployment.');
    await revalidateHostname(auth, host);
    await inspectResources(auth, host, target, { expected: resources, faceSearch: String(resources.faces) });
  };
  const configPath = join(instanceDirectory, 'wrangler.json');
  const projectRootFromConfig = relative(dirname(configPath), workspace).replaceAll('\\', '/');
  const config = instanceWranglerConfig(baseConfig, names, resources.databaseId, target.hostname, projectRootFromConfig, site, process.env, resources);
  await applyBuiltWorker(workspace, config, projectRootFromConfig);
  const serializeConfig = () => JSON.stringify(config, null, 2) + '\n';
  const writeConfig = () => writeFile(configPath, serializeConfig(), 'utf8');
  const runWrangler = (args) => {
    // A marker copied to another directory cannot redirect publication.
    // Check the actual config immediately before each Wrangler invocation.
    if (!lstatSync(configPath).isFile() || readFileSync(configPath, 'utf8') !== serializeConfig()
      || realpathSync(resolve(realpathSync(instanceDirectory), config.assets.directory)) !== join(realpathSync(workspace), 'dist/client')) {
      throw new Error('The verified Wrangler configuration or static assets directory changed.');
    }
    wrangler([...args, '--config', configPath, '--env=']);
  };
  await writeConfig();
  if (resources.faces) {
    await revalidate();
    config.vars.CADRORA_MODEL_SET = await syncModels(auth, resources, prepared, (bucket, key, filename) => {
      runWrangler(['r2', 'object', 'put', bucket + '/' + key, '--file', join('.artifacts/models', filename),
        '--content-type', 'application/octet-stream', '--force', '--remote']);
    });
    await writeConfig();
  }
  setupProgress('database');
  const settings = initialSettingsSql(site, declaredSettings, resources);
  const settingsPath = join(instanceDirectory, 'initial-settings.sql');
  if (settings) await writeFile(settingsPath, settings, 'utf8');
  await revalidate();
  await checkInstanceUpgrade(auth, resources);
  runWrangler(['d1', 'migrations', 'apply', 'DB', '--remote']);
  if (settings) {
    runWrangler(['d1', 'execute', 'DB', '--remote', '--file', settingsPath]);
  }
  setupProgress('publish');
  await revalidate();
  const secrets = await prepareRemoteSecrets({ ADMIN_SECRET_HASH: credentials.adminHash, AUTH_PEPPER: credentials.authPepper,
    TURNSTILE_SECRET_KEY: turnstileSecret });
  try {
    runWrangler(['deploy', '--secrets-file', secrets.secretsPath, '--tag', release.id, '--message', message]);
  } finally {
    await secrets.cleanup();
  }
  const version = await activeVersion(auth, names.worker, release);
  const bound = await attachHostname(auth, host);
  await verifyServing(release);
  const current = await activeVersion(auth, names.worker, release);
  if (current.deploymentId !== version.deploymentId || current.versionId !== version.versionId) {
    throw new Error('The active deployment changed during HTTPS verification.');
  }
  const receipt = { ...release, ...version, domainId: bound.domainId };
  await writeFile(join(instanceDirectory, 'release.json'), JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, [
      '### ' + release.hostname, '', '- Instance ' + release.instance, '- Commit ' + release.commit,
      '- Artifact SHA-256 ' + release.digest, '- Worker version ' + version.versionId,
      '- Deployment ' + version.deploymentId, '- Verified release ' + release.id, '',
    ].join('\n'));
  }
  await record(false);
  process.stdout.write(`Instance deployed: https://${target.hostname}\n`);
  if (credentials.credentialsPath) process.stdout.write(`Private admin credentials: ${credentials.credentialsPath}\n`);
  else process.stdout.write('Private admin credentials came from deployment secrets.\n');
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Instance deployment failed.'}\n`);
  process.exit(2);
}
