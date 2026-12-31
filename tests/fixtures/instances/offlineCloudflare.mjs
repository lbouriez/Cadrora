// Preloaded only in an isolated test checkout. No subprocess or fetch can
// escape to a live provider, including when the CLI changes unexpectedly.
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import timers from 'node:timers/promises';

const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const worker = 'cadrora-fixture';
const hostname = 'photos.example.org';
const state = { domains: [], db: [], buckets: [] };
const existing = process.env.SCENARIO === 'seedless-live';
if (existing) {
  state.domains.push({ id: 'domain', service: worker, hostname, zone_id: 'zone', environment: 'production' });
}
if (existing || process.env.SCENARIO === 'resume') {
  state.db.push({ name: worker, uuid: 'fixture-uuid' });
  state.buckets.push({ name: worker + '-media' });
}
const deploymentId = '33333333-3333-3333-3333-333333333333';
const versionId = '44444444-4444-4444-4444-444444444444';
const ok = (result) => Response.json({ success: true, result, errors: [] });
const log = (entry) => process.stdout.write('offline ' + entry + '\n');

timers.setTimeout = async () => {};
childProcess.spawnSync = (command, args, options) => {
  const success = { status: 0, stdout: '' };
  if (command === 'git') return { ...success, stdout: process.env.GITHUB_SHA + '\n' };
  if (command === 'npm' && args.join(' ') === 'run build') {
    log('build');
    return success;
  }
  if (args[0] === 'scripts/models/download.mjs') {
    if (options.env.CLOUDFLARE_API_TOKEN || options.env.AUTH_PEPPER) throw new Error('Secret reached model preparation');
    log('download');
    return { status: 1 };
  }
  if (args[0] !== 'node_modules/wrangler/bin/wrangler.js') throw new Error('Unexpected build or process');
  if (options.env.ADMIN_SECRET_HASH || options.env.AUTH_PEPPER || options.env.TURNSTILE_SECRET_KEY) {
    throw new Error('Worker secrets reached an unrelated command');
  }
  const config = JSON.parse(readFileSync(args[args.indexOf('--config') + 1], 'utf8'));
  if (config.name !== worker || !config.no_bundle || config.routes || config.vectorize || config.r2_buckets.length !== 1
    || config.vars.SITE_ORIGIN !== 'https://' + hostname) throw new Error('Unexpected Worker config');
  if (args[1] === 'd1') {
    if (args[2] === 'execute' && (existing || !args.includes('--file') || !existsSync(args[args.indexOf('--file') + 1]))) {
      throw new Error('Unexpected or missing D1 settings file');
    }
    log('d1-' + args[2]);
    if (process.env.SCENARIO === 'config-change' && args[2] === 'execute') {
      config.assets.directory = '../../../another-client';
      writeFileSync(args[args.indexOf('--config') + 1], JSON.stringify(config));
    }
    if (process.env.SCENARIO === 'interrupt' && args[2] === 'execute') return { status: 1 };
    return success;
  }
  if (args[1] === 'deploy') {
    state.path = args[args.indexOf('--secrets-file') + 1];
    if (!existsSync(state.path)) throw new Error('Missing release secrets');
    const secrets = JSON.parse(readFileSync(state.path, 'utf8'));
    const expected = { ...process.env };
    if (process.env.SCENARIO === 'resume') {
      const content = readFileSync('.artifacts/instances/fixture/admin-credentials.env', 'utf8');
      for (const name of ['ADMIN_SECRET_HASH', 'AUTH_PEPPER']) {
        expected[name] = content.split(name + '=')[1].split('\n')[0];
      }
    }
    if (Object.keys(secrets).length !== 3 ||
      ['ADMIN_SECRET_HASH', 'AUTH_PEPPER', 'TURNSTILE_SECRET_KEY'].some((name) => secrets[name] !== expected[name])) {
      throw new Error('Unexpected release secrets');
    }
    const message = Buffer.from(args[args.indexOf('--message') + 1]).subarray(0, 100).toString();
    state.annotations = { 'workers/tag': args[args.indexOf('--tag') + 1], 'workers/message': message };
    if (process.env.SCENARIO === 'version') state.annotations['workers/tag'] = 'stale';
    if (process.env.SCENARIO === 'attempt') state.annotations['workers/message'] = message.replace(/\.2$/u, '.1');
    log('publish');
    return success;
  }
  throw new Error('Unexpected Wrangler command');
};
syncBuiltinESMExports();
globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  if (url.hostname === hostname && url.pathname === '/cadrora-release.json' && !options.headers) {
    log('public-check');
    return Response.json(process.env.SCENARIO === 'stale' ? { release: 'old' }
      : JSON.parse(readFileSync('dist/client/cadrora-release.json', 'utf8')));
  }
  if (url.hostname === hostname && url.pathname === '/' && !options.headers) {
    log('public-home');
    const html = readFileSync('dist/client/index.html', 'utf8');
    return new Response(process.env.SCENARIO === 'wrong-home' ? html.replace('data-site="studio"', 'data-site="other"') : html,
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
  if (url.origin !== 'https://api.cloudflare.com' || options.headers.Authorization !== 'Bearer fixture-token') {
    throw new Error('Unexpected network target');
  }
  const path = url.pathname.slice('/client/v4/'.length);
  if (options.method !== 'GET') log('write ' + path.split('/').at(-1));
  if (path === 'zones') return ok(url.searchParams.get('name') === 'example.org'
    ? [{ id: 'zone', name: 'example.org', account: { id: account }, status: 'active',
      type: process.env.SCENARIO === 'partial' ? 'partial' : 'full', paused: process.env.SCENARIO === 'paused' }] : []);
  if (path === 'zones/zone/workers/routes' || path === 'zones/zone/dns_records') return ok([]);
  if (!path.startsWith('accounts/' + account + '/')) throw new Error('Wrong account');
  const route = path.slice(('accounts/' + account + '/').length);
  if (route === 'workers/domains') return ok(state.domains);
  if (route === 'workers/domains/records/domain' && state.domains.length === 1) {
    return ok({ ...state.domains[0], enabled: true });
  }
  if (existing && route === 'workers/scripts') return ok([{ id: worker, modified_on: 'today' }]);
  if (existing && route === 'workers/scripts/' + worker + '/settings') {
    const identity = { accountId: account, hostname, instance: 'fixture', databaseId: 'fixture-uuid', mediaBucketId: 'private-id' };
    const vars = { CADRORA_SITE_ID: process.env.CADRORA_SITE, SITE_ORIGIN: 'https://' + hostname,
      DEMO_SHOWCASE_ENABLED: 'false', ADMIN_AUTH_MODE: 'password',
      CADRORA_RESOURCE_ID: createHash('sha256').update(JSON.stringify(identity)).digest('hex') };
    return ok({ bindings: [{ type: 'd1', name: 'DB', database_id: 'fixture-uuid' },
      { type: 'r2_bucket', name: 'MEDIA_BUCKET', bucket_name: worker + '-media' },
      ...Object.entries(vars).map(([name, text]) => ({ type: 'plain_text', name, text }))] });
  }
  if (existing && route === 'd1/database/fixture-uuid/query') {
    const { sql } = JSON.parse(options.body);
    if (!sql.startsWith('SELECT ')) throw new Error('Unexpected database write');
    const row = sql.includes('sqlite_master') ? { tables: 12, compatible: 1, ledger: 1 } : { applied: 1 };
    return ok([{ success: true, results: [row] }]);
  }
  if (route === 'workers/scripts' || route === 'vectorize/v2/indexes') return ok([]);
  if (route === 'r2/buckets') {
    if (options.method === 'GET') return ok({ buckets: state.buckets });
    state.buckets.push(JSON.parse(options.body));
    return ok(state.buckets[0]);
  }
  if (route === 'd1/database') {
    if (options.method === 'GET') return ok(state.db);
    state.db.push({ name: worker, uuid: 'fixture-uuid' });
    return ok(state.db[0]);
  }
  if (route.endsWith('/domains/managed')) return ok({ bucketId: 'private-id', enabled: false });
  if (route.endsWith('/domains/custom')) return ok({ domains: [] });
  const service = 'workers/scripts/' + worker;
  if (route === service + '/deployments') {
    if (existsSync(state.path)) throw new Error('Secrets were not cleaned up');
    return ok({ deployments: [{ id: deploymentId, versions: [{ version_id: versionId, percentage: 100 }] }] });
  }
  if (route === service + '/versions/' + versionId) return ok({ id: versionId, annotations: state.annotations });
  if (route === service + '/domains/changeset') return ok({ added: [{ hostname }], updated: [], conflicting: [], removed: [] });
  if (route === service + '/domains/records') {
    const optionsSent = JSON.parse(options.body);
    if (optionsSent.override_existing_dns_record || optionsSent.override_existing_origin) throw new Error('Replacement rejected');
    state.domains = [{ id: 'domain', service: worker, hostname, zone_id: 'zone', environment: 'production' }];
    return ok({});
  }
  throw new Error('Unexpected Cloudflare route');
};
