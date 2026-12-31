import { completeList } from './cloudflare.mjs';

/** Verify account and active zone before Wrangler creates any remote resource. */
export async function verifyAccountZone({ accountId, hostname, token, fetcher = fetch }) {
  if (!/^[a-f0-9]{32}$/u.test(accountId)) throw new Error('CLOUDFLARE_ACCOUNT_ID must be a 32-character Cloudflare account ID.');
  if (!token) throw new Error('CLOUDFLARE_API_TOKEN is required for an isolated instance deployment.');

  const parts = hostname.split('.');
  for (let offset = 0; offset < parts.length - 1; offset += 1) {
    const zoneName = parts.slice(offset).join('.');
    const query = new URLSearchParams({ 'account.id': accountId, name: zoneName, match: 'all' });
    const zones = await completeList({ token, fetcher }, 'zones?' + query, 'Cloudflare zone preflight');
    if (!zones.length) continue;
    const zone = zones[0];
    if (zones.length !== 1 || zone?.name !== zoneName || zone.account?.id !== accountId) break;
    if (zone.status !== 'active') throw new Error('Cloudflare zone ' + zoneName + ' is not active.');
    if (typeof zone.id !== 'string' || !/^[a-z0-9_-]+$/iu.test(zone.id)) throw new Error('Invalid Cloudflare zone ID.');
    // Only a full, unpaused zone can establish an unused DNS name.
    // Existing bindings are identified separately by their exact domain ID.
    return { zoneId: zone.id, zoneName, authoritative: zone.type === 'full' && zone.paused === false };
  }
  throw new Error('No active Cloudflare zone for ' + hostname + ' belongs to the selected account.');
}
