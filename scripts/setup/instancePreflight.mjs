import { createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inspectResources } from '../instances/resources.mjs';
import { inspectHostname } from '../instances/domain.mjs';
import { checkInstanceUpgrade } from '../release/migrationSafety.mjs';
import { listSiteProfiles, loadSiteProfile } from '../sites/loadProfile.mjs';
import { assertManifestTarget, assertSiteTarget, instanceResourceNames, parseInstanceArguments, pendingIdentity, readInitialSettings, validateInstanceTarget } from '../instances/instanceConfig.mjs';

// Keep the wire format in sync with src/server/auth/password.ts. Existing
// credentials may have a longer salt than the default 32 bytes.
export function validAdminPair(adminHash, pepper) {
  const [algorithm, salt, hash, extra] = (adminHash ?? '').split('$');
  return algorithm === 'hmac-sha256' && extra === undefined && Buffer.byteLength(pepper ?? '') >= 32
    && /^[A-Za-z0-9_-]{43,}$/u.test(salt ?? '') && salt.length % 4 !== 1
    && /^[A-Za-z0-9_-]{43}$/u.test(hash ?? '');
}

export function validateSavedCredentials(content) {
  const values = Object.fromEntries(content.split(/\r?\n/u).filter((line) => /^[A-Z_]+=/u.test(line)).map((line) => {
    const separator = line.indexOf('=');
    return [line.slice(0, separator), line.slice(separator + 1)];
  }));
  if (!values.ADMIN_PASSWORD || !validAdminPair(values.ADMIN_SECRET_HASH, values.AUTH_PEPPER)) {
    throw new Error('Saved admin credentials are incomplete. Restore the original private credential file; do not regenerate it.');
  }
  const [, salt, hash] = values.ADMIN_SECRET_HASH.split('$');
  const expected = createHmac('sha256', `cadrora-password-admin-v1:${values.AUTH_PEPPER}`)
    .update(`${salt}:${values.ADMIN_PASSWORD}`, 'utf8').digest();
  const actual = Buffer.from(hash, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Error('Saved admin credentials do not match. Restore the original private credential file.');
  }
  return { authPepper: values.AUTH_PEPPER, adminHash: values.ADMIN_SECRET_HASH };
}

export function validateTurnstileKeys(environment) {
  for (const key of [environment.TURNSTILE_SECRET_KEY, environment.VITE_TURNSTILE_SITE_KEY]) {
    if (/^[123]x00000000000000000000/u.test(key?.trim() ?? '')) {
      throw new Error('Turnstile test credentials are not allowed for deployment.');
    }
  }
}

function checkTarget(profile, target, workspace) {
  const site = loadSiteProfile(profile, workspace);
  assertSiteTarget(site, target, false, listSiteProfiles(workspace));
  return site;
}

export async function checkInstallation({ target, environment = process.env, workspace = process.cwd(), fetcher = fetch }) {
  const accountId = environment.CLOUDFLARE_ACCOUNT_ID;
  const token = environment.CLOUDFLARE_API_TOKEN;
  validateTurnstileKeys(environment);
  const directory = resolve(workspace, '.artifacts', 'instances', target.instance);
  const credentialPath = resolve(directory, 'admin-credentials.env');
  const hasCredentials = existsSync(credentialPath);
  const credentials = hasCredentials && validateSavedCredentials(readFileSync(credentialPath, 'utf8'));
  const path = resolve(directory, 'manifest.json');
  const manifest = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
  const selected = { ...target, profile: environment.CADRORA_SITE?.trim() || 'studio' };
  const site = checkTarget(selected.profile, selected, workspace);
  let identity;
  if (manifest) {
    if (manifest.pending && credentials) {
      identity = pendingIdentity(credentials, site, readInitialSettings(site, workspace), manifest.resourceId);
    }
    assertManifestTarget(manifest, selected, identity);
    if (!hasCredentials) throw new Error('This installation has lost its local credentials. Restore them before deploying again.');
  }
  const worker = instanceResourceNames(target.instance).worker;
  const host = await inspectHostname({ accountId, token, fetcher }, target.hostname, worker);
  const plan = await inspectResources({ accountId, token, fetcher }, host, selected, {
    manifest, hasCredentials, pendingIdentity: identity, faceSearch: environment.CADRORA_FACE_SEARCH || undefined,
  });
  await checkInstanceUpgrade({ accountId, token, fetcher }, plan);
  return { host, plan };
}

if (import.meta.main && process.argv[2] === '--check-target') {
  try {
    if (process.argv.length !== 6) throw new Error('Expected profile, instance and hostname.');
    checkTarget(process.argv[3], validateInstanceTarget(process.argv[4], process.argv[5]), process.cwd());
    process.stdout.write('target-ok\n');
  } catch {
    // The wizard explains the refusal in the chosen language.
    process.exitCode = 1;
  }
} else if (import.meta.main) {
  try {
    const { host, plan } = await checkInstallation({ target: parseInstanceArguments(process.argv.slice(2)) });
    process.stdout.write('CADRORA_PROGRESS:target:' + (host.domainId ? 'attached' : 'free') + ':' + (plan.fresh ? 'create' : 'reuse') + ':' + String(plan.faces) + '\n');
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Installation preflight failed.'}\n`);
    process.exitCode = 1;
  }
}
