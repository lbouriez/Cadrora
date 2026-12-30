import { spawnSync } from 'node:child_process';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertManifestTarget,
  assertSiteTarget,
  instanceResourceNames,
  instanceUsage,
  instanceWranglerConfig,
  parseInstanceArguments,
} from './instanceConfig.mjs';
import { listSiteProfiles, loadSiteProfile } from '../sites/loadProfile.mjs';
import { inspectResources, provisionResources } from './resources.mjs';
import { attachHostname, inspectHostname, revalidateHostname } from './domain.mjs';

const wranglerPath = 'node_modules/wrangler/bin/wrangler.js';
const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(scriptDirectory, '..', '..');

function setupProgress(code) {
  if (process.env.CADRORA_SETUP_PROGRESS === '1') process.stdout.write(`CADRORA_PROGRESS:${code}\n`);
}

function run(command, argumentsList, options = {}) {
  const result = spawnSync(command, argumentsList, {
    cwd: workspace,
    encoding: options.capture ? 'utf8' : undefined,
    env: { ...process.env, ...options.env, CI: 'true', NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false' },
    stdio: options.capture ? 'pipe' : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = options.capture ? `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() : '';
    throw new Error(`${options.label ?? command} failed with status ${String(result.status ?? 1)}${details ? `:\n${details}` : '.'}`);
  }
  return options.capture ? String(result.stdout ?? '') : '';
}

function wrangler(argumentsList, options = {}) {
  if (!existsSync(resolve(workspace, wranglerPath))) throw new Error('Wrangler is not installed. Run npm ci first.');
  return run(process.execPath, [wranglerPath, ...argumentsList], { ...options, label: options.label ?? 'Wrangler' });
}

function parseJson(output, label) {
  try {
    return JSON.parse(output);
  } catch {
    throw new Error(`${label} did not return valid JSON.`);
  }
}

function parseEnvironment(content) {
  const values = new Map();
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator > 0) values.set(line.slice(0, separator), line.slice(separator + 1));
  }
  return values;
}

function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}. Configure it before provisioning an instance.`);
  return value;
}

async function ensureCredentials(instanceDirectory) {
  const environmentHash = process.env.ADMIN_SECRET_HASH?.trim();
  const environmentPepper = process.env.AUTH_PEPPER?.trim();
  if (environmentHash || environmentPepper) {
    if (!environmentHash || !environmentPepper) throw new Error('ADMIN_SECRET_HASH and AUTH_PEPPER must be supplied together.');
    if (!/^hmac-sha256\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/u.test(environmentHash)
      || Buffer.byteLength(environmentPepper, 'utf8') < 32) {
      throw new Error('Deployment credentials have an invalid format. Regenerate them outside CI without printing their values.');
    }
    return { adminHash: environmentHash, authPepper: environmentPepper, credentialsPath: null };
  }
  if (process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true') {
    throw new Error('CI deployments require stable ADMIN_SECRET_HASH and AUTH_PEPPER secrets.');
  }
  const credentialsPath = join(instanceDirectory, 'admin-credentials.env');
  if (!existsSync(credentialsPath)) {
    run(process.execPath, ['scripts/setup/adminCredentials.mjs', '--output', credentialsPath]);
  }
  const values = parseEnvironment(await readFile(credentialsPath, 'utf8'));
  const authPepper = values.get('AUTH_PEPPER');
  const adminHash = values.get('ADMIN_SECRET_HASH');
  if (!authPepper || !adminHash || !values.get('ADMIN_PASSWORD')) {
    throw new Error(`Private credentials are incomplete at ${credentialsPath}.`);
  }
  return { adminHash, authPepper, credentialsPath };
}

async function syncModels(bucketName, configPath) {
  run(process.execPath, ['scripts/models/download.mjs']);
  for (const filename of ['face_detection_yunet_2023mar.onnx', 'face_recognition_sface_2021dec.onnx']) {
    wrangler([
      'r2', 'object', 'put', `${bucketName}/models/v1/${filename}`,
      '--file', join('.artifacts/models', filename),
      '--content-type', 'application/octet-stream', '--force', '--remote',
      '--config', configPath, '--env=',
    ]);
  }
}

const argumentsList = process.argv.slice(2);
if (argumentsList.includes('--help')) {
  process.stdout.write(instanceUsage());
  process.stdout.write('Creates or reuses isolated Cloudflare resources, deploys Cadrora, and attaches the exact hostname.\n');
  process.exit(0);
}

try {
  const target = parseInstanceArguments(argumentsList);
  const siteId = process.env.CADRORA_SITE?.trim() || 'studio';
  const site = loadSiteProfile(siteId, workspace);
  assertSiteTarget(site, target, process.env.CADRORA_SEED_DEMO?.trim().toLowerCase() === 'true', listSiteProfiles(workspace));
  const accountId = requiredEnvironment('CLOUDFLARE_ACCOUNT_ID');
  const apiToken = requiredEnvironment('CLOUDFLARE_API_TOKEN');
  requiredEnvironment('VITE_TURNSTILE_SITE_KEY');
  const turnstileSecret = requiredEnvironment('TURNSTILE_SECRET_KEY');
  const names = instanceResourceNames(target.instance);
  const auth = { accountId, token: apiToken };
  const host = await inspectHostname(auth, target.hostname, names.worker);
  process.stdout.write(`Cloudflare hostname verified: ${host.hostname} (${host.domainId ? 'already attached' : 'free'}).\n`);
  const instanceDirectory = resolve(workspace, '.artifacts', 'instances', target.instance);
  await mkdir(instanceDirectory, { recursive: true });
  const manifestPath = join(instanceDirectory, 'manifest.json');
  const manifest = existsSync(manifestPath) ? parseJson(await readFile(manifestPath, 'utf8'), 'Instance manifest') : undefined;
  assertManifestTarget(manifest, target);
  const hasCredentials = Boolean(process.env.ADMIN_SECRET_HASH && process.env.AUTH_PEPPER)
    || existsSync(join(instanceDirectory, 'admin-credentials.env'));
  if (manifest && !hasCredentials) throw new Error('Restore the original administrator credentials before publishing.');
  const plan = await inspectResources(auth, host, target, { manifest, hasCredentials, faceSearch: process.env.CADRORA_FACE_SEARCH });
  const credentials = await ensureCredentials(instanceDirectory);

  process.stdout.write(`Provisioning isolated instance ${target.instance} for ${target.hostname}.\n`);
  setupProgress('resources');
  const resources = await provisionResources(auth, host, target, plan, process.env.CADRORA_D1_LOCATION?.trim());
  const record = async (pending) => writeFile(manifestPath, JSON.stringify({
    createdBy: 'scripts/instances/deploy.mjs', resources: names, pending, ...target,
    accountId, resourceId: resources.resourceId, databaseId: resources.databaseId, mediaBucketId: resources.mediaBucketId,
    faces: resources.faces, modelsBucketId: resources.modelsBucketId, indexCreated: resources.indexCreated,
    ...(!pending ? { deployedAt: new Date().toISOString() } : {}),
  }, null, 2) + '\n', 'utf8');
  if (!resources.workerExists) await record(true);
  const revalidate = async () => {
    await revalidateHostname(auth, host);
    await inspectResources(auth, host, target, { expected: resources, faceSearch: String(resources.faces) });
  };
  const baseConfig = JSON.parse(await readFile(resolve(workspace, 'wrangler.jsonc'), 'utf8'));
  const configPath = join(instanceDirectory, 'wrangler.json');
  const projectRootFromConfig = relative(dirname(configPath), workspace).replaceAll('\\', '/');
  const config = instanceWranglerConfig(baseConfig, names, resources.databaseId, target.hostname, projectRootFromConfig, site, process.env, resources);
  const secretsPath = join(instanceDirectory, 'deploy-secrets.env');
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  await writeFile(
    secretsPath,
    `ADMIN_SECRET_HASH=${JSON.stringify(credentials.adminHash)}\nAUTH_PEPPER=${JSON.stringify(credentials.authPepper)}\nTURNSTILE_SECRET_KEY=${JSON.stringify(turnstileSecret)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  );
  try { await chmod(secretsPath, 0o600); } catch { /* Windows uses the ignored private directory boundary. */ }

  try {
    // Invoke npm through Node on Windows: spawnSync cannot execute .cmd shims
    // without a shell. The guided installer also supports a portable Node copy.
    const npmCli = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    setupProgress('build');
    run(process.platform === 'win32' ? process.execPath : 'npm',
      process.platform === 'win32' ? [npmCli, 'run', 'build'] : ['run', 'build'],
      { env: { CADRORA_SITE: siteId, VITE_APP_NAME: site.name } });
    setupProgress('database');
    await revalidate();
    wrangler(['d1', 'migrations', 'apply', 'DB', '--remote', '--config', configPath, '--env=']);
    if (site.deployment?.initialSettingsSql) {
      wrangler(['d1', 'execute', 'DB', '--remote', '--file', site.deployment.initialSettingsSql, '--config', configPath, '--env=']);
    }
    if (resources.faces) {
      setupProgress('models');
      await syncModels(names.modelsBucket, configPath);
    }
    setupProgress('publish');
    await revalidate();
    wrangler(['deploy', '--config', configPath, '--secrets-file', secretsPath, '--env=']);
    await attachHostname(auth, host);
  } finally {
    await rm(secretsPath, { force: true });
  }

  await record(false);
  process.stdout.write(`Instance deployed: https://${target.hostname}\n`);
  if (credentials.credentialsPath) process.stdout.write(`Private admin credentials: ${credentials.credentialsPath}\n`);
  else process.stdout.write('Private admin credentials came from deployment secrets.\n');
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Instance deployment failed.'}\n`);
  process.exit(2);
}
