import { featureFlagVars } from '../config/featureFlags.mjs';
import { profileWorkerVars } from '../sites/loadProfile.mjs';

const instancePattern = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/u;
const hostnamePattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u;

export function instanceUsage(command = 'npm run deploy:instance --') {
  return `Usage: ${command} --instance <name> --hostname <domain-or-subdomain> --confirm\n`;
}

export function parseInstanceArguments(argumentsList) {
  const instanceIndex = argumentsList.indexOf('--instance');
  const hostnameIndex = argumentsList.indexOf('--hostname');
  const instance = instanceIndex >= 0 ? argumentsList[instanceIndex + 1]?.trim().toLowerCase() : undefined;
  const hostname = hostnameIndex >= 0 ? argumentsList[hostnameIndex + 1]?.trim().toLowerCase() : undefined;
  const valueIndexes = new Set([instanceIndex + 1, hostnameIndex + 1]);
  const known = new Set(['--instance', '--hostname', '--confirm']);
  const unknown = argumentsList.filter((argument, index) => !known.has(argument) && !valueIndexes.has(index));
  if (argumentsList.length !== 5 || unknown.length > 0 || !instance || !hostname || !argumentsList.includes('--confirm')) {
    throw new Error(instanceUsage().trim());
  }
  if (instance === 'preview') throw new Error('Instance preview is reserved.');
  if (!instancePattern.test(instance)) {
    throw new Error('Instance names use 1-30 lowercase letters, numbers, or internal hyphens.');
  }
  if (!hostnamePattern.test(hostname)) {
    throw new Error('Hostname must be an exact domain or subdomain without a scheme, port, path, or wildcard.');
  }
  return { hostname, instance };
}

export function instanceResourceNames(instance) {
  if (!instancePattern.test(instance) || instance === 'preview') throw new Error('Invalid or reserved instance.');
  const prefix = `cadrora-${instance}`;
  return {
    database: prefix,
    faceIndex: `${prefix}-face-index`,
    mediaBucket: `${prefix}-media`,
    modelsBucket: `${prefix}-models`,
    worker: prefix,
  };
}

export function assertManifestTarget(manifest, target) {
  if (!manifest) return;
  if (manifest.instance !== target.instance || manifest.hostname !== target.hostname) {
    throw new Error(
      `Instance ${target.instance} is already recorded for ${String(manifest.hostname ?? 'an unknown hostname')}. Use the original hostname or a new instance name.`,
    );
  }
}

export function assertSiteTarget(profile, target, showcaseEnabled = false, profiles = [profile]) {
  if (target.instance === 'preview') throw new Error('Instance preview is reserved.');
  if (showcaseEnabled) throw new Error('The public showcase must never be seeded by an isolated instance deployment.');
  if (profile.deployment?.initialSettingsSql && profile.deployment.initialSettingsSql !== 'sites/' + profile.id + '/initial-settings.sql') {
    throw new Error('Invalid site-specific initial settings path.');
  }
  const pinnedInstance = profile.deployment?.instance;
  const pinnedHostname = profile.deployment?.hostname;
  if (Boolean(pinnedInstance) !== Boolean(pinnedHostname)) {
    throw new Error(`Site profile ${profile.id} must specify both deployment instance and hostname when pinned.`);
  }
  if (pinnedInstance && (target.instance !== pinnedInstance || target.hostname !== pinnedHostname)) {
    throw new Error(`Site profile ${profile.id} may deploy only as ${profile.deployment.instance} on ${profile.deployment.hostname}.`);
  }
  if (profiles.some((candidate) => candidate.id !== profile.id && candidate.deployment?.instance === target.instance)) {
    throw new Error(`Instance ${target.instance} is reserved by another site profile.`);
  }
}

export function instanceWranglerConfig(baseConfig, names, databaseId, hostname, projectRootFromConfig, site, environment = {}, resources = {}) {
  const config = structuredClone(baseConfig);
  const fromProjectRoot = (path) => `${projectRootFromConfig}/${path.replace(/^\.\//u, '')}`;
  config.name = names.worker;
  delete config.env;
  // Wrangler resolves these paths relative to the generated config, not the process cwd.
  config.$schema = fromProjectRoot(config.$schema);
  config.main = fromProjectRoot(config.main);
  config.assets.directory = fromProjectRoot(config.assets.directory);
  // The deploy command must never manage routes in unattended Wrangler.
  // The explicit host attachment is checked before and after publication.
  delete config.route;
  delete config.routes;
  config.workers_dev = false;
  config.preview_urls = false;
  config.vars.DEMO_SHOWCASE_ENABLED = 'false';
  Object.assign(config.vars, profileWorkerVars(site));
  if (site.id) config.vars.CADRORA_SITE_ID = site.id;
  config.vars.SITE_ORIGIN = 'https://' + hostname;
  config.vars = featureFlagVars(config.vars, environment);
  config.d1_databases[0] = {
    ...config.d1_databases[0],
    database_id: databaseId,
    database_name: names.database,
    migrations_dir: fromProjectRoot(config.d1_databases[0].migrations_dir),
  };
  config.r2_buckets[0] = { ...config.r2_buckets[0], bucket_name: names.mediaBucket };
  if (resources.resourceId) config.vars.CADRORA_RESOURCE_ID = resources.resourceId;
  if (resources.faces === true) {
    config.r2_buckets[1] = { ...config.r2_buckets[1], bucket_name: names.modelsBucket };
    config.vectorize[0] = { ...config.vectorize[0], index_name: names.faceIndex };
  } else {
    config.r2_buckets = config.r2_buckets.slice(0, 1);
    delete config.vectorize;
  }
  return config;
}
