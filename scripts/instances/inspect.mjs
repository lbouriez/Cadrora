import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentDeployment } from './releaseProof.mjs';
import { inspectHostname } from './domain.mjs';
import { assertSiteTarget, instanceResourceNames, instanceWranglerConfig, parseInstanceArguments } from './instanceConfig.mjs';
import { inspectResources } from './resources.mjs';
import { listSiteProfiles, loadSiteProfile } from '../sites/loadProfile.mjs';

// Recreate the local config for backups of CI-managed sites. Never provision,
// generate credentials, or infer an unattached Worker from matching names.
export async function inspectInstance(target, auth, siteId, root) {
  const profile = loadSiteProfile(siteId, root);
  assertSiteTarget(profile, target, false, listSiteProfiles(root));
  const host = await inspectHostname(auth, target.hostname, instanceResourceNames(target.instance).worker);
  if (!host.domainId) throw new Error('This hostname is not attached to the expected Worker.');
  const resources = await inspectResources(auth, host, { ...target, profile: siteId });
  const base = JSON.parse(await readFile(join(root, 'wrangler.jsonc'), 'utf8'));
  const config = instanceWranglerConfig(base, resources.names, resources.databaseId, target.hostname, '../../..', profile, {}, resources);
  const directory = join(root, '.artifacts', 'instances', target.instance);
  await mkdir(directory, { recursive: true });
  const path = join(directory, 'wrangler.json');
  await writeFile(path, JSON.stringify(config, null, 2) + '\n', 'utf8');
  return path;
}

if (import.meta.main) {
  try {
    const auth = { accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN };
    const target = parseInstanceArguments(process.argv.slice(2));
    const path = await inspectInstance(target, auth,
      process.env.CADRORA_SITE?.trim() || 'studio', fileURLToPath(new URL('../../', import.meta.url)));
    if (process.env.CADRORA_LEGACY_TARGET === 'true') await currentDeployment(auth, instanceResourceNames(target.instance).worker);
    process.stdout.write('Verified local configuration ' + path + '\n');
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : 'Inspection failed.') + '\n');
    process.exitCode = 2;
  }
}
