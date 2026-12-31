import { createHmac } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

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
  return validateInstanceTarget(instance, hostname);
}

function validateInstanceTarget(instance, hostname) {
  if (instance === 'preview') throw new Error('Instance preview is reserved.');
  if (typeof instance !== 'string' || !instancePattern.test(instance)) {
    throw new Error('Instance names use 1-30 lowercase letters, numbers, or internal hyphens.');
  }
  if (typeof hostname !== 'string' || !hostnamePattern.test(hostname)) {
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

// Before the first Worker exists there are no live bindings to identify
// the selected profile. Bind the pending resources to the checked admin
// pair and the exact initial D1 identity, without persisting either secret.
export function pendingIdentity(credentials, site, settings, resourceId) {
  return createHmac('sha256', credentials.authPepper).update(JSON.stringify([
    'cadrora-install-v1', credentials.adminHash, resourceId, site.id, site.name,
    site.defaultLanguage ?? 'fr', settings?.replaceAll('\r\n', '\n'),
  ])).digest('hex');
}

export function assertManifestTarget(manifest, target, identity) {
  if (!manifest) return;
  if (manifest.instance !== target.instance || manifest.hostname !== target.hostname) {
    throw new Error(
      `Instance ${target.instance} is already recorded for ${String(manifest.hostname ?? 'an unknown hostname')}. Use the original hostname or a new instance name.`,
    );
  }
  if (manifest.pending === true) {
    if (!target.profile || manifest.profile !== target.profile) {
      throw new Error('Pending installation requires the original CADRORA_SITE profile.');
    }
    if (typeof identity !== 'string' || !/^[a-f0-9]{64}$/u.test(identity) || manifest.pendingIdentity !== identity) {
      throw new Error('Pending installation identity unverified. Restore the original administrator credentials and profile settings or review the installation manually.');
    }
  }
}

function initialSettingsPath(profile) {
  const path = profile.deployment?.initialSettingsSql;
  if (path !== undefined && path !== 'sites/' + profile.id + '/initial-settings.sql') {
    throw new Error('Invalid site-specific initial settings path.');
  }
  return path;
}

// Read once before provisioning, so an absent or empty declared file cannot
// leave a half-migrated database or silently fall back to a different seed.
export function readInitialSettings(profile, workspace) {
  const relative = initialSettingsPath(profile);
  if (!relative) return undefined;
  const path = join(workspace, relative);
  const sql = lstatSync(path, { throwIfNoEntry: false })?.isFile() && readFileSync(path, 'utf8');
  if (!sql || !sql.trim()) throw new Error('Missing or empty profile settings file: ' + relative);
  return sql;
}

export function initialSettingsSql(profile, declared, resources) {
  if (declared !== undefined) return declared;
  // A profile without a seed inherits migration 002's Cadrora/fr identity.
  // Initialize only a new or verified pending installation, never a live one.
  if (resources.workerExists !== false) return undefined;
  const language = profile.defaultLanguage ?? 'fr';
  if (profile.name === 'Cadrora' && language === 'fr') return undefined;
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  return `UPDATE site_settings
SET site_name = ${quote(profile.name)}, default_language = ${quote(language)},
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 1 AND site_name = 'Cadrora' AND default_language = 'fr'
  AND updated_at = '2026-09-20T00:00:00.000Z';`;
}

export function assertSiteTarget(profile, target, showcaseEnabled = false, profiles = [profile]) {
  validateInstanceTarget(target.instance, target.hostname);
  if (showcaseEnabled) throw new Error('The public showcase must never be seeded by an isolated instance deployment.');
  initialSettingsPath(profile);
  const pinnedInstance = profile.deployment?.instance;
  const pinnedHostname = profile.deployment?.hostname;
  if (Boolean(pinnedInstance) !== Boolean(pinnedHostname)) {
    throw new Error(`Site profile ${profile.id} must specify both deployment instance and hostname when pinned.`);
  }
  if (pinnedInstance && (target.instance !== pinnedInstance || target.hostname !== pinnedHostname)) {
    throw new Error(`Site profile ${profile.id} may deploy only as ${profile.deployment.instance} on ${profile.deployment.hostname}.`);
  }
  for (const candidate of profiles) {
    if (candidate.id === profile.id) continue;
    if (candidate.deployment?.instance?.trim().toLowerCase() === target.instance
      || candidate.deployment?.hostname?.trim().toLowerCase() === target.hostname) {
      throw new Error('The instance or hostname is reserved by another site profile.');
    }
  }
}

export function assertClientDirectory(baseConfig) {
  if (baseConfig.assets?.directory !== './dist/client' && baseConfig.assets?.directory !== 'dist/client') {
    throw new Error('The verified static assets directory must be dist/client.');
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
  assertClientDirectory(baseConfig);
  config.assets.directory = fromProjectRoot('dist/client');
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
