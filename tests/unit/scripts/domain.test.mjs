import { describe, expect, it, vi } from 'vitest';
import { attachHostname, inspectHostname } from '../../../scripts/instances/domain.mjs';

const accountId = 'a'.repeat(32);
const hostname = 'photos.example.org';
const worker = 'cadrora-photos';
const domain = { zone_id: 'zone', hostname, id: 'domain', service: worker, enabled: true, environment: 'production' };
const plan = { added: [{ hostname }], conflicting: [], updated: [], removed: [] };
const free = { zoneId: 'zone', zoneName: 'example.org', hostname, worker, domainId: null };

function provider(change = {}) {
  const state = { domains: [], routes: [], dns: [], plan, ...change };
  const fetcher = vi.fn(async (url, options) => {
    const ok = (result) => Response.json({ success: true, result });
    expect(url.origin).toBe('https://api.cloudflare.com');
    expect(options.redirect).toBe('error');
    expect(options.headers.Authorization).toBe('Bearer fake-token');
    if (url.pathname.endsWith('/zones')) return ok(url.searchParams.get('name') === 'example.org'
      ? [{ id: 'zone', name: 'example.org', account: { id: accountId }, status: 'active' }] : []);
    if (url.pathname.endsWith('/workers/domains')) {
      expect(url.searchParams.get('hostname')).toBe(state.hostname ?? hostname);
      expect(url.searchParams.has('service')).toBe(false);
      return ok(state.domains);
    }
    if (url.pathname.endsWith('/workers/routes')) return ok(state.routes);
    if (url.pathname.endsWith('/dns_records')) {
      if (state.dnsFailure) return state.dnsFailure();
      return ok(state.dns.filter((r) => r.name === url.searchParams.get('name')
        && (!url.searchParams.has('type') || url.searchParams.get('type') === r.type)));
    }
    if (url.pathname.endsWith('/domains/changeset')) {
      if (state.planFailure) return Response.json({ success: false }, { status: 503 });
      if (state.dnsDuringPlan) state.dns = state.dnsDuringPlan;
      expect(url.searchParams.get('replace_state')).toBe('false');
      return ok(state.plan);
    }
    if (url.pathname.endsWith('/domains/records') && options.method === 'PUT') {
      if (state.duringWrite) return state.duringWrite();
      state.domains = [domain];
      return ok({});
    }
    throw new Error('Unexpected request');
  });
  const auth = { accountId, token: 'fake-token', fetcher };
  return {
    read: () => inspectHostname(auth, state.hostname ?? hostname, worker),
    attach: (initial) => attachHostname(auth, initial),
    writes: () => fetcher.mock.calls.filter(([, o]) => o.method !== 'GET').map(([url, o]) => ({
      path: url.pathname, method: o.method, body: JSON.parse(o.body),
    })),
    state,
  };
}

describe('non-replacing Custom Domain publication', () => {
  it('binds a free exact hostname once with explicit no-overwrite options, then checks the live binding', async () => {
    const api = provider();
    const initial = await api.read();
    expect(initial).toEqual(free);
    const bound = await api.attach(initial);
    expect(bound.domainId).toBe(domain.id);
    expect(await api.attach(bound)).toEqual(bound);
    const origins = [{ hostname, zone_id: 'zone', enabled: true, previews_enabled: false }];
    const prefix = '/client/v4/accounts/' + accountId + '/workers/scripts/' + worker + '/domains/';
    expect(api.writes()).toEqual([
      { method: 'POST', path: prefix + 'changeset', body: origins },
      { method: 'PUT', path: prefix + 'records', body: { origins, override_existing_dns_record: false,
        override_existing_origin: false, override_scope: false } },
    ]);
  });
  it('uses a known active domain without rewriting it and rejects a changed ID', async () => {
    const api = provider({ domains: [domain] });
    const binding = await api.read();
    await api.attach(binding);
    api.state.domains = [{ ...domain, id: 'another-domain' }];
    await expect(api.attach(binding)).rejects.toThrow('changed');
    expect(api.writes()).toEqual([]);
  });
  it.each([
    { domains: [{ ...domain, service: 'other-worker' }] }, { domains: [{ ...domain, enabled: false }] },
    { domains: [{ ...domain, zone_id: 'different' }] }, { domains: [{ ...domain, environment: 'preview' }] },
    { domains: [{}] }, { domains: [domain, domain] }, { domains: null },
    { dns: [{ type: 'CNAME', name: hostname }] }, { dns: [{ type: 'A', name: hostname }] },
    { dns: [{ type: 'AAAA', name: '*.example.org' }] }, { dns: [{ type: 'unknown', name: hostname }] },
    { routes: [{ pattern: '*example.org/*', script: 'other' }] },
    { routes: [{ pattern: 'https://photos.example.org/some-page/*' }] }, { routes: [{}] },
  ])('refuses conflicting or uncertain state %j with zero mutations', async (state) => {
    const api = provider(state);
    await expect(api.read()).rejects.toThrow();
    expect(api.writes()).toEqual([]);
  });
  it('leaves unrelated routes, mail and verification records intact', async () => {
    const api = provider({ dns: [{ type: 'TXT', name: hostname }, { type: 'MX', name: hostname }],
      routes: [{ pattern: 'www.example.org/*' }] });
    await expect(api.read()).resolves.toEqual(free);
    expect(api.writes()).toEqual([]);
  });
  it.each([
    () => Response.json({ success: false, result: [] }), () => new Response('not JSON'),
    () => Response.json({ success: true, result: [], result_info: { total_pages: 2 } }),
    () => Response.json({ success: true, result: [] }, { status: 403 }),
    () => { throw new Error('fake-token'); },
  ])('refuses unknown DNS state without leaking provider errors', async (dnsFailure) => {
    const api = provider({ dnsFailure });
    await expect(api.read()).rejects.toThrow(/^DNS check/u);
    expect(api.writes()).toEqual([]);
  });
  it('detects an intervening DNS change after build', async () => {
    const api = provider();
    const initial = await api.read();
    api.state.dns = [{ type: 'A', name: hostname }];
    await expect(api.attach(initial)).rejects.toThrow('DNS');
    expect(api.writes()).toEqual([]);
  });
  it('refuses a delegated parent before provisioning, even if the exact DNS query was empty', async () => {
    const api = provider({ hostname: 'photos.team.example.org', dns: [{ type: 'NS', name: 'team.example.org' }] });
    await expect(api.read()).rejects.toThrow('Delegated');
    expect(api.writes()).toEqual([]);
    api.state.dns = [{ type: 'A', name: 'team.example.org' }];
    await expect(api.read()).resolves.toMatchObject({ hostname: 'photos.team.example.org' });
  });
  it('checks DNS again if a wildcard appears during changeset preparation', async () => {
    const api = provider({ dnsDuringPlan: [{ type: 'A', name: '*.example.org' }] });
    await expect(api.attach(await api.read())).rejects.toThrow('DNS');
    expect(api.writes().map((r) => r.method)).toEqual(['POST']);
  });
  it.each([
    { errors: {} }, { errors: null }, { errors: '' }, { errors: ['failure'] }, { result_info: [] },
    ...[{ total_count: 1, total_pages: 1 }, { total_count: '0' }, { page: false }, { per_page: '1' },
      { cursors: [] }, { cursor: false }, { cursors: { after: 'another' } }, { cursors: { before: {} } },
    ].map((result_info) => ({ result_info })),
  ])('rejects contradictory or malformed list metadata %j', async (details) => {
    const api = provider({ dnsFailure: () => Response.json({ success: true, result: [], ...details }) });
    await expect(api.read()).rejects.toThrow(/^DNS check/u);
    expect(api.writes()).toEqual([]);
  });
  it('accepts empty page and cursor responses', async () => {
    const api = provider({ dnsFailure: () => Response.json({ success: true, errors: [], result: [],
      result_info: { total_count: 0, page: 1, total_pages: 0, per_page: 100, count: 0, cursor: null, cursors: { after: '' } } }) });
    await expect(api.read()).resolves.toEqual(free);
  });
  it.each([
    { planFailure: true }, { plan: {} }, { plan: { ...plan, conflicting: [{ hostname }] } },
    { plan: { ...plan, updated: [{ hostname }] } }, { plan: { ...plan, removed: [{ hostname }] } },
    { plan: { ...plan, added: [{ hostname: 'wrong.example.org' }] } },
    { plan: { ...plan, added: [{ hostname, enabled: false }] } },
    { plan: { ...plan, added: [{ hostname, previews_enabled: true }] } },
  ])('requires a free, unambiguous changeset', async (state) => {
    const api = provider(state);
    await expect(api.attach(await api.read())).rejects.toThrow();
    expect(api.writes().map((r) => r.method)).toEqual(['POST']);
  });
  it('never retries a last-moment conflict with relaxed flags', async () => {
    const api = provider({ duringWrite: () => new Response('conflict', { status: 409 }) });
    await expect(api.attach(await api.read())).rejects.toThrow('409');
    expect(api.writes()).toHaveLength(2);
    expect(api.writes()[1].body.override_existing_origin).toBe(false);
  });
});
