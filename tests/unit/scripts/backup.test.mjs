import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createArchive, privateDestination, verifyArchive } from '../../../scripts/backup/archive.mjs';
import { digest, migrationFiles, readSnapshot, referencedObjects, validateData } from '../../../scripts/backup/data.mjs';
import { remoteReader } from '../../../scripts/backup/remote.mjs';

const stamp = '2026-10-01T10:00:00.000Z';
let base;
let archive;
let db;
let source;

function initialize(last = 999) {
  db = new DatabaseSync(':memory:');
  for (const { name, sql } of migrationFiles()) if (Number.parseInt(name, 10) <= last) db.exec(sql);
  db.exec(readFileSync('sites/studio/initial-settings.sql', 'utf8'));
  source = {
    async query(sql, params = []) { return db.prepare(sql).all(...params); },
    async object() { return new Response('image').body; },
  };
}

function records(count) {
  db.prepare(`INSERT INTO events (id,slug,title,starts_at,timezone,visibility,access,created_at,updated_at)
    VALUES ('studio-1','first','First',?,'UTC','unlisted','protected',?,?)`).run(stamp, stamp, stamp);
  db.prepare(`INSERT INTO event_credentials VALUES ('studio-1','hash-only',7,?)`).run(stamp);
  db.prepare(`INSERT INTO imports (id,event_id,state,total_photos,completed_photos,created_at,updated_at)
    VALUES ('batch','studio-1','completed',?,?,?,?)`).run(count, count, stamp, stamp);
  const photo = db.prepare(`INSERT INTO photos (id,event_id,import_id,filename,content_type,width,height,sort_key,
    state,face_state,created_at,updated_at) VALUES (?,'studio-1','batch',?,'image/jpeg',640,480,?,'published','ready',?,?)`);
  const variant = db.prepare(`INSERT INTO photo_variants (photo_id,variant,storage_key,content_type,byte_size,
    width,height,checksum_sha256,created_at) VALUES (?, ?, ?, 'image/jpeg',5,640,480,?,?)`);
  for (let n = 1; n <= count; n++) {
    const id = 'id-' + n;
    photo.run(id, 'Été ' + n + '.jpg', String(n), stamp, stamp);
    for (const name of ['thumb', 'large', 'original']) {
      variant.run(id, name, 'events/studio-1/photos/' + id + '/0/' + name + '.jpg', digest('image'), stamp);
    }
  }
}

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'cadrora-copy-'));
  archive = join(base, 'archive');
  initialize();
});
afterEach(async () => {
  db.close();
  await rm(base, { recursive: true, force: true });
});

describe('private, consistent studio snapshots', () => {
  it('paginates real compound primary keys across page boundaries and rotates grants only on restore', async () => {
    records(101);
    const snapshot = await readSnapshot(source);
    expect(snapshot.photos).toHaveLength(101);
    expect(referencedObjects(snapshot)).toHaveLength(303);
    const target = validateData(snapshot, { rotateGrants: true });
    expect(target.event_credentials[0].access_version).toBe(8);
    expect(snapshot.event_credentials[0].access_version).toBe(7);
    expect(target.photos.every((entry) => entry.face_state === 'disabled')).toBe(true);
    expect(target).not.toHaveProperty('faces');
    expect(target).not.toHaveProperty('sessions');
  });

  it('replays the hidden directory after unlisted public galleries and enforces the live listing trigger', async () => {
    db.exec('UPDATE site_settings SET gallery_directory_enabled=1');
    records(1);
    db.exec("DELETE FROM event_credentials; UPDATE events SET access='public'; UPDATE site_settings SET gallery_directory_enabled=0");
    await createArchive(source, archive, 'studio');
    const { data } = await verifyArchive(archive);
    expect(data.events[0]).toMatchObject({ access: 'public', visibility: 'unlisted' });
    expect(data.site_settings[0].gallery_directory_enabled).toBe(0);
    data.events[0].visibility = 'published';
    expect(() => validateData(data)).toThrow(/inconsistent/u);
  });

  it('can archive the prior 049 schema using trusted defaults for newly introduced columns', async () => {
    db.close();
    initialize(49);
    records(1);
    const result = await createArchive(source, archive, 'studio');
    expect(result.objects).toBe(3);
    const { data } = await verifyArchive(archive);
    expect(data.events[0]).toMatchObject({ selection_quota: null, selection_revision: 0, selection_version: 0 });
    expect(data.selection_submissions).toEqual([]);
  });

  it.each(['pending', 'variants_ready'])('refuses to restore an unresolved legacy cancellation (%s)', async (state) => {
    db.close();
    initialize(49);
    records(1);
    db.exec("UPDATE imports SET state='cancelled';");
    db.prepare('UPDATE photos SET state=?').run(state);
    await expect(createArchive(source, archive, 'studio')).rejects.toThrow(/migration 059/u);
    expect(existsSync(archive)).toBe(false);
    expect(db.prepare('SELECT state FROM photos').get().state).toBe(state);
  });

  it('normalizes legacy covers and edits after loading 058 rows without touching the source or removing files', async () => {
    db.close();
    initialize(58);
    records(52);
    db.exec(`UPDATE imports SET state='cancelled', total_photos=51, completed_photos=50;
      INSERT INTO imports (id,event_id,state,total_photos,completed_photos,replacement_photo_id,created_at,updated_at)
        SELECT 'replacement',event_id,'completed',1,1,'id-1',created_at,updated_at FROM imports;
      UPDATE photos SET liked=1, selected_for_retouch=1, selection_note='Retouch' WHERE id='id-1';
      UPDATE photos SET import_id='replacement' WHERE id='id-51';
      UPDATE photos SET state='deleted' WHERE id='id-52';
      DELETE FROM photo_variants WHERE photo_id='id-52';
      UPDATE events SET cover_photo_id='id-52'`);
    const sourceRows = await readSnapshot(source);
    expect(sourceRows.photos.filter(row => row.state === 'published')).toHaveLength(51);
    await createArchive(source, archive, 'studio');
    const { data, objects } = await verifyArchive(archive, { rotateGrants: true });
    expect(data.events[0]).toMatchObject({ cover_photo_id: null, revision: 2 });
    expect(data.photos.find(row => row.id === 'id-1')).toMatchObject({ liked: 1, selected_for_retouch: 1, selection_note: 'Retouch' });
    expect(data.photos.find(row => row.id === 'id-51')).toMatchObject({ state: 'variants_ready', import_id: 'replacement' });
    expect(data.photos.filter(row => row.state === 'published')).toHaveLength(50);
    expect(data.imports.find(row => row.id === 'batch')).toMatchObject({ state: 'cancelled', total_photos: 51 });
    expect(objects).toEqual(referencedObjects(sourceRows));
    expect(objects.filter(row => row.storage_key.endsWith('/original.jpg'))).toHaveLength(51);
    expect(validateData(data)).toEqual(data);
    expect(await readSnapshot(source)).toEqual(sourceRows);
  });

  it('refuses ambiguous or unsupported archive data without executing it', async () => {
    records(1);
    const snapshot = await readSnapshot(source);
    expect(() => validateData({ ...snapshot, sessions: [] })).toThrow(/malformed/u);
    expect(() => validateData({ ...snapshot, event_credentials: [] })).toThrow(/credential/u);
    const changed = structuredClone(snapshot);
    changed.events[0].extra = 'unrecognized';
    expect(() => validateData(changed)).toThrow(/column/u);
    const invalidKey = structuredClone(snapshot);
    invalidKey.photo_variants[0].storage_key = 'events/../unrelated';
    expect(() => validateData(invalidKey)).toThrow(/media key/u);
    expect(db.prepare('SELECT COUNT(*) AS n FROM events').get().n).toBe(1);
  });

  it('fails before copying an active batch or a pending deletion', async () => {
    records(1);
    db.exec("UPDATE imports SET state='processing'");
    await expect(createArchive(source, archive, 'studio')).rejects.toThrow(/imports/u);
    db.exec("UPDATE imports SET state='completed'");
    db.exec(`INSERT INTO maintenance_jobs (id,kind,state,payload_json,idempotency_key,available_at,created_at,updated_at)
      VALUES ('job','delete_photo_media','pending','{}','queued',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`);
    await expect(createArchive(source, archive, 'studio')).rejects.toThrow(/cleanup/u);
    expect(existsSync(archive)).toBe(false);
  });

  it('leaves no completion manifest if an object, provider identity or settings change during export', async () => {
    records(1);
    await expect(createArchive({ ...source, object: () => new Response('wrong').body }, archive, 'studio'))
      .rejects.toThrow(/checksum/u);
    expect(existsSync(join(archive, 'manifest.json'))).toBe(false);
    const move = join(base, 'move');
    await expect(createArchive({ ...source, recheck() { throw new Error('identity changed'); } }, move, 'studio'))
      .rejects.toThrow(/identity changed/u);
    expect(existsSync(join(move, 'manifest.json'))).toBe(false);
    const change = join(base, 'change');
    await expect(createArchive({ ...source, recheck() { db.exec("UPDATE site_settings SET site_name='Another'"); } },
      change, 'studio')).rejects.toThrow(/data changed/u);
    expect(existsSync(join(change, 'manifest.json'))).toBe(false);
  });

  it('requires new, private destinations and rejects missing inventory and altered data', async () => {
    await expect(privateDestination('docs/studio-copy')).rejects.toThrow(/outside/u);
    await mkdir(archive);
    await expect(privateDestination(archive)).rejects.toThrow(/fresh name/u);
    const folder = join(base, 'verified');
    await createArchive(source, folder, 'studio');
    const extra = join(folder, 'objects', 'other.bin');
    await writeFile(extra, 'untracked');
    await expect(verifyArchive(folder)).rejects.toThrow(/inventory/u);
    await rm(extra);
    await writeFile(join(folder, 'studio.json'), '{}');
    await expect(verifyArchive(folder)).rejects.toThrow(/checksum/u);
  });
});

describe('read-only export adapter', () => {
  const accountId = 'a'.repeat(32);
  const target = { profile: 'studio', instance: 'luna', hostname: 'photos.example.org' };
  const bucket = 'cadrora-luna-media';
  const worker = 'cadrora-luna';
  const binding = digest(JSON.stringify({ accountId, hostname: target.hostname, instance: target.instance,
    databaseId: 'db-id', mediaBucketId: 'bucket-id' }));
  function fixture() {
    const state = { domain: 'domain-id', public: false, d1: [], reads: [] };
    const fetcher = vi.fn(async (input, options) => {
      const url = new URL(input);
      expect(url.origin).toBe('https://api.cloudflare.com');
      expect(options.redirect).toBe('error');
      const route = url.pathname.replace('/client/v4/', '').replace('accounts/' + accountId + '/', '');
      const ok = (result) => Response.json({ success: true, result, errors: [] });
      if (route === 'd1/database/db-id/query') {
        if (options.method !== 'POST') throw new Error('expected read query');
        state.d1.push(JSON.parse(options.body));
        return ok([{ success: true, meta: { changes: 0 }, results: [{ value: 1 }] }]);
      }
      if (options.method !== 'GET') throw new Error('unexpected provider write');
      if (route === 'zones') return ok([{ name: target.hostname, status: 'active', id: 'zone', account: { id: accountId } }]);
      if (route === 'workers/domains') return ok([{ hostname: target.hostname, zone_id: 'zone', service: worker,
        id: state.domain, enabled: true }]);
      if (route === 'zones/zone/workers/routes') return ok([]);
      if (route === 'workers/scripts') return ok([{ id: worker, modified_on: stamp }]);
      if (route === 'workers/scripts/' + worker + '/settings') return ok({ bindings: [
        { type: 'd1', name: 'DB', database_id: 'db-id' }, { type: 'r2_bucket', name: 'MEDIA_BUCKET', bucket_name: bucket },
        { type: 'plain_text', name: 'SITE_ORIGIN', text: 'https://' + target.hostname },
        { type: 'plain_text', name: 'ADMIN_AUTH_MODE', text: 'password' },
        { type: 'plain_text', name: 'DEMO_SHOWCASE_ENABLED', text: 'false' },
        { type: 'plain_text', name: 'CADRORA_SITE_ID', text: 'studio' },
        { type: 'plain_text', name: 'CADRORA_RESOURCE_ID', text: binding },
      ] });
      if (route === 'r2/buckets') return ok({ buckets: [{ name: bucket }] });
      if (route.endsWith('/domains/managed')) return ok({ bucketId: 'bucket-id', enabled: state.public });
      if (route.endsWith('/domains/custom')) return ok({ domains: [] });
      if (route === 'd1/database') return ok([{ name: worker, uuid: 'db-id' }]);
      if (route.startsWith('r2/buckets/' + bucket + '/objects/')) {
        state.reads.push(route);
        return new Response('image');
      }
      throw new Error('unexpected provider operation');
    });
    return { state, auth: { accountId, token: 'offline-fixture', fetcher } };
  }

  it('pins the source, limits reads to a single SELECT and detects reassignment', async () => {
    const { state, auth } = fixture();
    const reader = await remoteReader(target, auth);
    await expect(reader.query('SELECT ? AS value', [1])).resolves.toEqual([{ value: 1 }]);
    await expect(reader.query('UPDATE site_settings SET id=1')).rejects.toThrow(/read/u);
    await expect(reader.query('SELECT 1; SELECT 2')).rejects.toThrow(/read/u);
    expect(state.d1).toEqual([{ sql: 'SELECT ? AS value', params: [1] }]);
    await expect(new Response(await reader.object('events/gallery/photos/photo/0/medium.jpg')).text()).resolves.toBe('image');
    expect(state.reads).toHaveLength(1);
    await reader.recheck();
    state.domain = 'different';
    await expect(reader.recheck()).rejects.toThrow(/ownership/u);
  });

  it('stops before reading any data if a bucket becomes public or a profile changes', async () => {
    const { state, auth } = fixture();
    state.public = true;
    await expect(remoteReader(target, auth)).rejects.toThrow(/private/u);
    state.public = false;
    await expect(remoteReader({ ...target, profile: 'different' }, auth)).rejects.toThrow(/profile/u);
    expect(state.d1).toEqual([]);
    expect(state.reads).toEqual([]);
  });
});
