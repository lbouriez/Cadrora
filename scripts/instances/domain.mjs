import { verifyAccountZone } from './accountPreflight.mjs';
import { cloudflareJson, completeList } from './cloudflare.mjs';

// HTTPS and HTTP conflicts count, even if they only cover one path. A Worker
// Route can intercept traffic before a matching Custom Domain is invoked.
function routeCoversHost(pattern, hostname) {
  if (typeof pattern !== 'string') throw new Error('Invalid Worker Route.');
  const host = pattern.replace(/^https?:\/\//iu, '').split('/')[0].toLowerCase();
  if (!/^\*?[a-z0-9.-]*$/u.test(host) || !host) throw new Error('Unknown Worker Route pattern.');
  return host === hostname || (host.startsWith('*') && hostname.endsWith(host.slice(1)));
}

async function requireUnusedDNS(auth, zone, hostname) {
  const labels = hostname.split('.');
  const zoneDepth = zone.zoneName.split('.').length;
  const candidates = [hostname];
  // A new exact name can silently eclipse a wildcard site. Refuse this as
  // well, even though the wildcard DNS record itself would not be deleted.
  while (labels.length > zoneDepth) {
    labels.shift();
    candidates.push('*.' + labels.join('.'));
    // An intermediate NS delegation makes this zone's empty response for
    // the requested hostname inconclusive, even without a wildcard record.
    if (labels.length > zoneDepth) {
      const name = labels.join('.');
      const query = new URLSearchParams({ name, type: 'NS', per_page: '100' });
      const delegation = await completeList(auth, 'zones/' + zone.zoneId + '/dns_records?' + query, 'DNS delegation check');
      if (delegation.length) throw new Error('Delegated or uncertain DNS authority for ' + name + '. Verify the authoritative zone.');
    }
  }
  for (const name of candidates) {
    const query = new URLSearchParams({ name, per_page: '100' });
    const records = await completeList(auth, 'zones/' + zone.zoneId + '/dns_records?' + query, 'DNS check');
    for (const record of records) {
      // Mail and verification records can coexist with an apex website.
      // Refuse unknown record types rather than guessing about their purpose.
      if (record?.name !== name || !['TXT', 'MX', 'CAA'].includes(record.type)) {
        throw new Error('Existing or unknown DNS record for ' + name + '. Choose a verified unused hostname.');
      }
    }
  }
}

async function activeDomainId(auth, hostname, worker, zoneId) {
  const prefix = 'accounts/' + auth.accountId + '/workers/domains';
  const query = new URLSearchParams({ hostname });
  const domains = await completeList(auth, prefix + '?' + query, 'Custom Domain check');
  if (!domains.length) return null;
  const [current] = domains;
  const matches = (domain) => domain?.hostname === hostname && domain.zone_id === zoneId
    && domain.service === worker && (domain.environment === undefined || domain.environment === 'production');
  if (domains.length !== 1 || !matches(current) || typeof current.id !== 'string'
    || !current.id.trim() || /^\.{1,2}$/u.test(current.id)) {
    throw new Error('Custom Domain conflict or unknown assignment for ' + hostname + '. No reassignment is allowed.');
  }
  // The public SinglePage domain schema does not guarantee an enabled flag.
  // Wrangler reads a single record by its opaque ID. Never substitute a
  // service-filtered search, which could hide a competing assignment.
  const record = current.enabled === undefined
    ? (await cloudflareJson(auth, prefix + '/records/' + encodeURIComponent(current.id), 'Custom Domain record')).result
    : current;
  if (!matches(record) || record.id !== current.id || record.enabled !== true) {
    throw new Error('Custom Domain is inactive or its identity could not be confirmed.');
  }
  return current.id;
}

export async function inspectHostname(auth, hostname, worker) {
  const { authoritative, ...zone } = await verifyAccountZone({ ...auth, hostname });
  const domainId = await activeDomainId(auth, hostname, worker, zone.zoneId);
  const routes = await completeList(auth, 'zones/' + zone.zoneId + '/workers/routes', 'Worker Route check');
  if (routes.some((route) => routeCoversHost(route?.pattern, hostname))) {
    throw new Error('An existing Worker Route covers ' + hostname + '. Review the routing before continuing.');
  }
  // Bound Custom Domains have Cloudflare-managed DNS. They require no PUT.
  if (!domainId) {
    if (!authoritative) {
      throw new Error('New Custom Domains require a full, active Cloudflare DNS zone with routing enabled. Check zone type and pause status.');
    }
    await requireUnusedDNS(auth, zone, hostname);
  }
  return { ...zone, hostname, worker, domainId };
}

export async function revalidateHostname(auth, expected) {
  const actual = await inspectHostname(auth, expected.hostname, expected.worker);
  if (actual.zoneId !== expected.zoneId || actual.domainId !== expected.domainId) {
    throw new Error('Hostname routing changed during publication. Check the target before retrying.');
  }
}

export async function attachHostname(auth, expected) {
  await revalidateHostname(auth, expected);
  if (expected.domainId) return expected;

  // Use the pinned Wrangler Custom Domain protocol directly. Its unattended
  // helper enables both overrides, including after an unreadable changeset.
  const prefix = 'accounts/' + auth.accountId + '/workers/scripts/' + expected.worker + '/domains/';
  const origins = [{ hostname: expected.hostname, zone_id: expected.zoneId, enabled: true, previews_enabled: false }];
  const { result: plan } = await cloudflareJson(auth, prefix + 'changeset?replace_state=false',
    'Custom Domain plan', { method: 'POST', body: origins });
  if (!Array.isArray(plan?.added) || plan.added.length !== 1 || plan.added[0]?.hostname !== expected.hostname
    || (plan.added[0].zone_id !== undefined && plan.added[0].zone_id !== expected.zoneId)
    || (plan.added[0].enabled !== undefined && plan.added[0].enabled !== true)
    || (plan.added[0].previews_enabled !== undefined && plan.added[0].previews_enabled !== false)
    || ['removed', 'updated', 'conflicting'].some((key) => !Array.isArray(plan[key]) || plan[key].length)) {
    throw new Error('Unsafe or incomplete Custom Domain plan. Existing routing must be preserved.');
  }
  await revalidateHostname(auth, expected);
  await cloudflareJson(auth, prefix + 'records', 'Custom Domain attachment', {
    method: 'PUT',
    body: { origins, override_scope: false, override_existing_origin: false, override_existing_dns_record: false },
  });
  const result = await inspectHostname(auth, expected.hostname, expected.worker);
  if (!result.domainId || result.zoneId !== expected.zoneId) {
    throw new Error('Custom Domain attachment could not be verified. Check Cloudflare before retrying.');
  }
  return result;
}
