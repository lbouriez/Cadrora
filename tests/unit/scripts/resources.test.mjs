import { describe, expect, it, vi } from 'vitest';
import { inspectResources, provisionResources } from '../../../scripts/instances/resources.mjs';

const target = { profile: 'studio', hostname: 'photo.example.org', instance: 'photo' };
const host = { ...target, worker: 'cadrora-photo', domainId: null };
const accountId = 'a'.repeat(32);
const media = host.worker + '-media';
const models = host.worker + '-models';
const indexName = host.worker + '-face-index';
const database = { name: host.worker, uuid: 'db-id' };
const index = { config: { dimensions: 128, metric: 'cosine' }, created_on: '2026-12-01T00:00:00Z', name: indexName };
const metadata = { propertyName: 'partition_id', indexType: 'string' };

function provider(changes = {}) {
  const state = { db: [], buckets: [], scripts: [], indexes: [], fields: [], ...changes };
  const fetcher = vi.fn(async (url, options) => {
    const ok = (result) => Response.json({ success: true, errors: [], result });
    const path = url.pathname.split('/' + accountId + '/')[1];
    if (options.method === 'POST') {
      const body = JSON.parse(options.body);
      if (path === 'd1/database' && body.name === database.name) { state.db.push(database); return ok(database); }
      if (path === 'r2/buckets') { state.buckets.push(body); return ok(body); }
      if (path === 'vectorize/v2/indexes') { state.indexes.push(index); return ok(index); }
      if (path.endsWith('/metadata_index/create')) { state.fields.push(body); return ok({ mutationId: 'sent' }); }
    }
    if (path === 'workers/scripts') return ok(state.scripts);
    if (path === 'workers/scripts/' + host.worker + '/settings') return ok({ bindings: state.bindings });
    if (path === 'd1/database') return ok(state.db);
    if (path === 'r2/buckets') return ok({ buckets: state.buckets });
    if (path.endsWith('/domains/managed')) {
      const name = path.split('/')[2];
      return ok({ bucketId: state.bucketId ?? 'id-' + name, enabled: state.exposed === name });
    }
    if (path.endsWith('/domains/custom')) return ok({ domains: state.custom ?? [] });
    if (path === 'vectorize/v2/indexes') return ok(state.indexes);
    if (path.endsWith('/metadata_index/list')) return Response.json({ success: true, result: { metadataIndexes: state.fields }, result_info: state.info });
    throw new Error('unexpected Cloudflare operation');
  });
  const auth = { accountId, token: 'fixture', fetcher };
  const currentHost = () => ({ ...host, domainId: state.attached ? 'domain' : null });
  const inspect = (options) => inspectResources(auth, currentHost(), target, options);
  const provision = async (options) => provisionResources(auth, currentHost(), target, await inspect(options));
  const publish = (resources) => {
    state.attached = true;
    state.scripts = [{ id: host.worker, modified_on: 'today' }];
    state.bindings = [{ type: 'd1', name: 'DB', database_id: database.uuid },
      { type: 'plain_text', name: 'CADRORA_SITE_ID', text: target.profile },
      { type: 'r2_bucket', name: 'MEDIA_BUCKET', bucket_name: media },
      { type: 'plain_text', name: 'SITE_ORIGIN', text: 'https://' + target.hostname },
      { type: 'plain_text', name: 'DEMO_SHOWCASE_ENABLED', text: 'false' },
      { type: 'plain_text', name: 'ADMIN_AUTH_MODE', text: 'password' },
      { type: 'plain_text', name: 'CADRORA_RESOURCE_ID', text: resources.resourceId }];
    if (resources.faces) state.bindings.push({ type: 'r2_bucket', name: 'MODELS_BUCKET', bucket_name: models },
      { type: 'vectorize', name: 'FACE_INDEX', index_name: indexName });
    fetcher.mockClear();
  };
  const writes = () => fetcher.mock.calls.filter(([, op]) => op.method !== 'GET');
  return { state, inspect, publish, provision, writes, fetcher };
}

describe('isolation of Cloudflare resources', () => {
  it('distinguishes absent metadata pagination from a truncated list', async () => {
    const api = provider({ info: null });
    api.publish(await api.provision({ faceSearch: 'true' }));
    await expect(api.inspect()).resolves.toMatchObject({ faces: true });
    api.state.fields = [{ propertyName: 'partition_id', type: 'String' }];
    await expect(api.inspect()).resolves.toMatchObject({ faces: true });
    api.state.fields = [{ ...metadata, type: 'number' }];
    await expect(api.inspect()).rejects.toThrow('type string');
    api.state.info = { total_pages: 2 };
    await expect(api.inspect()).rejects.toThrow('incomplete list');
  });
  it.each([false, true])('allows only the same deployment on a fresh runner, faces=%s', async (faces) => {
    const api = provider();
    const created = await api.provision({ faceSearch: String(faces) });
    expect(api.writes()).toHaveLength(faces ? 5 : 2);
    expect(created).toMatchObject({ databaseId: database.uuid, mediaBucketId: 'id-' + media, faces });
    expect(created.resourceId).toMatch(/^[a-f0-9]{64}$/u);
    api.publish(created);
    const second = await api.provision();
    expect(second).toMatchObject({ resourceId: created.resourceId, faces, workerExists: true });
    expect(api.writes()).toEqual([]);
    if (!faces) expect(api.fetcher.mock.calls.some(([url]) => /vectorize|models/u.test(url.pathname))).toBe(false);
    api.state.bucketId = 'another-bucket';
    await expect(api.inspect()).rejects.toThrow('identity');
    expect(api.writes()).toEqual([]);
  });

  it('permits a verified interrupted local creation but refuses a completed manifest after Worker deletion', async () => {
    const api = provider();
    const created = await api.provision();
    await expect(api.inspect()).rejects.toThrow('ownership');
    const pendingIdentity = 'a'.repeat(64);
    const manifest = { ...created, profile: target.profile, pending: true, pendingIdentity };
    await expect(api.inspect({ manifest, pendingIdentity })).resolves.toMatchObject({ resourceId: created.resourceId });
    await expect(api.inspect({ manifest })).rejects.toThrow('identity');
    await expect(api.inspect({ manifest: { ...manifest, pendingIdentity: undefined }, pendingIdentity })).rejects.toThrow('identity');
    await expect(api.inspect({ manifest, pendingIdentity: 'b'.repeat(64) })).rejects.toThrow('identity');
    await expect(api.inspect({ manifest: { ...manifest, profile: 'other' }, pendingIdentity })).rejects.toThrow('profile');
    await expect(api.inspect({ manifest: { ...created, pending: false } })).rejects.toThrow('ownership');
  });

  it('pins the selected profile and the original domain when rechecking a source', async () => {
    const api = provider();
    api.publish(await api.provision());
    const expected = await api.inspect();
    await expect(api.inspect({ expected: { ...expected, domainId: 'other' } })).rejects.toThrow('ownership');
    api.state.bindings.find(({ name }) => name === 'CADRORA_SITE_ID').text = 'other';
    await expect(api.inspect()).rejects.toThrow('profile');
    expect(api.writes()).toEqual([]);
  });

  it('requires legacy installations to have both bindings and an exact domain attachment', async () => {
    const api = provider();
    api.publish(await api.provision({ faceSearch: 'true' }));
    api.state.bindings = api.state.bindings.filter(({ name }) => !['CADRORA_RESOURCE_ID', 'CADRORA_SITE_ID'].includes(name));
    await expect(api.inspect()).resolves.toMatchObject({ faces: true });
    api.state.attached = false;
    await expect(api.inspect()).rejects.toThrow('ownership');
    api.state.attached = true;
    api.state.bindings[0].database_id = 'other';
    await expect(api.inspect()).rejects.toThrow('bindings');
  });

  it.each(['CADRORA_RESOURCE_ID', 'CADRORA_SITE_ID'])('refuses a current installation with a missing %s', async (key) => {
    const api = provider();
    api.publish(await api.provision({ faceSearch: 'true' }));
    api.state.bindings = api.state.bindings.filter(({ name }) => name !== key);
    await expect(api.inspect()).rejects.toThrow('ownership');
    expect(api.writes()).toEqual([]);
  });

  it.each([
    { db: [database] }, { db: [database, database] }, { buckets: [{ name: media }] }, { indexes: [index] },
  ])('refuses orphaned names before writing %j', async (orphan) => {
    const api = provider(orphan);
    await expect(api.provision({ faceSearch: 'true' })).rejects.toThrow();
    expect(api.writes()).toEqual([]);
  });

  it.each([
    { exposed: media }, { exposed: models }, { custom: [{ enabled: true }] }, { custom: [{}] },
    { fields: [] }, { fields: [{ ...metadata, indexType: 'number' }] },
    { indexes: [{ ...index, config: { dimensions: 256, metric: 'cosine' } }] },
    { indexes: [{ ...index, config: { dimensions: 128, metric: 'euclidean' } }] },
  ])('refuses an uncertain, public or incompatible inventory before writing %j', async (change) => {
    const api = provider();
    const complete = await api.provision({ faceSearch: 'true' });
    api.publish(complete);
    Object.assign(api.state, change);
    await expect(api.provision({ faceSearch: 'true' })).rejects.toThrow();
    expect(api.writes()).toEqual([]);
  });
});
