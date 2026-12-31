import { describe, expect, it, vi } from 'vitest';
import { attachHostname, inspectHostname } from '../../../scripts/instances/domain.mjs';

const accountId = 'a'.repeat(32);
const hostname = 'photos.example.org';
const worker = 'cadrora-photos';
const domain = { zone_id: 'zone', hostname, id: 'domain', service: worker, enabled: true, environment: 'production' };
const summary = { ...domain, enabled: undefined };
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
      ? [{ id: 'zone', name: 'example.org', account: { id: accountId }, status: 'active', type: 'full', paused: false, ...state.zone }] : []);
    if (url.pathname.endsWith('/workers/domains')) {
      expect(url.searchParams.get('hostname')).toBe(state.hostname ?? hostname);
      expect(url.searchParams.has('service')).toBe(false);
      return Response.json({ success: true, result: state.domains, errors: state.errors, result_info: state.domainInfo });
    }
    if (url.pathname === '/client/v4/accounts/' + accountId + '/workers/domains/records/domain') {
      expect(options.method).toBe('GET');
      if (state.recordFailure) return Response.json({ success: false }, { status: 403 });
      return ok(state.record);
    }
    if (url.pathname.endsWith('/workers/routes')) return ok(state.routes);
    if (url.pathname.endsWith('/dns_records')) {
      if (state.dnsFailure) return state.dnsFailure();
      return ok(state.dns.filter((r) => r.name === url.searchParams.get('name')
        && (!url.searchParams.has('type') || url.searchParams.get('type') === r.type)));
    }
    if (url.pathname.endsWith('/domains/changeset')) {
      if (state.planFailure) return Response.json({ success: false }, { status: 503 });
      if (state.zoneDuringPlan) state.zone = state.zoneDuringPlan;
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
    recordReads: () => fetcher.mock.calls.filter(([url]) => url.pathname.includes('/workers/domains/records/')).length,
    writes: () => fetcher.mock.calls.filter(([, o]) => o.method !== 'GET').map(([url, o]) => ({
      path: url.pathname, method: o.method, body: JSON.parse(o.body),
    })),
    state,
  };
}

describe('non-replacing Custom Domain publication', () => {
  it('accepts an empty Workers error slice only with a valid domain and no reported errors', async () => {
    await expect(provider({ domains: [domain], errors: null }).read()).resolves.toMatchObject({ domainId: domain.id });
    await expect(provider({ domains: [domain], errors: ['failure'] }).read()).rejects.toThrow('invalid response');
    await expect(provider({ domains: [summary], errors: null }).read()).rejects.toThrow();
  });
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
  it.each([{ type: 'partial' }, { type: 'secondary' }, { type: undefined }, { paused: true },
    { paused: 'false' }, { paused: undefined }])('requires authoritative operational DNS for a new binding %j', async (zone) => {
    const api = provider({ zone });
    await expect(api.read()).rejects.toThrow('full, active');
    expect(api.writes()).toEqual([]);
    api.state.domains = [domain];
    const binding = await api.read();
    await expect(api.attach(binding)).resolves.toEqual(binding);
    expect(api.writes()).toEqual([]);
  });
  it('rechecks zone authority after the plan before sending the attachment', async () => {
    const api = provider({ zoneDuringPlan: { paused: true } });
    await expect(api.attach(await api.read())).rejects.toThrow('full, active');
    expect(api.writes().map((r) => r.method)).toEqual(['POST']);
  });
  it('uses a known active domain without rewriting it and rejects a changed ID', async () => {
    const api = provider({ domains: [domain] });
    const binding = await api.read();
    await api.attach(binding);
    api.state.domains = [{ ...domain, id: 'another-domain' }];
    await expect(api.attach(binding)).rejects.toThrow('changed');
    expect(api.writes()).toEqual([]);
    expect(api.recordReads()).toBe(0);
  });
  it('resolves a summary without enabled using the exact Wrangler record and checks it again before attachment', async () => {
    const api = provider({ domains: [summary], record: domain,
      domainInfo: { page: 1, total_pages: 1, total_count: 1, count: 1 } });
    const binding = await api.read();
    expect(binding.domainId).toBe(domain.id);
    await expect(api.attach(binding)).resolves.toEqual(binding);
    api.state.record = { ...domain, service: 'changed' };
    await expect(api.attach(binding)).rejects.toThrow('Custom Domain');
    expect(api.recordReads()).toBe(3);
    expect(api.writes()).toEqual([]);
  });
  it.each([
    { record: null }, { record: [domain] }, { record: {} }, { recordFailure: true },
    ...[{ enabled: false }, { enabled: 'true' }, { enabled: undefined }, { id: 'other' }, { zone_id: 'other' },
      { hostname: 'other.example.org' }, { service: 'other' }, { environment: 'preview' }]
      .map((fields) => ({ record: { ...domain, ...fields } })),
  ])('never assumes an active domain when the exact record is uncertain %j', async (change) => {
    const api = provider({ domains: [summary], ...change });
    await expect(api.read()).rejects.toThrow('Custom Domain');
    expect(api.writes()).toEqual([]);
  });
  it.each([
    { domains: [summary, summary] }, { domains: [{ ...domain, enabled: false }] },
    { domains: [{ ...summary, service: 'other' }] }, { domains: [{ ...summary, id: '..' }] },
    { domainInfo: { total_pages: 2 } }, { domainInfo: { count: 0 } },
    { domainInfo: { cursors: { after: 'more' } } },
  ])('rejects an inconsistent listing before the detail request %j', async (change) => {
    const api = provider({ domains: [summary], record: domain, ...change });
    await expect(api.read()).rejects.toThrow('Custom Domain');
    expect(api.recordReads()).toBe(0);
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
