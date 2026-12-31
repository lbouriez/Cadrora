import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { unstable_splitSqlQuery as splitSql } from 'wrangler';
import { objectPath, privateDestination, verifyArchive, verifyRestoredMedia } from './archive.mjs';
import { ArchiveError, assertArchive, clearSeeds, dataHash, digest, hideDirectory, insertValues, localReader, migrationFiles, readSnapshot, tables } from './data.mjs';

async function step(label, operation) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    // Do not include DB or storage errors. They may contain private values.
    throw new ArchiveError('Local restore stopped at ' + label +
      '. Keep the original copy and choose a fresh private directory after resolving the problem.');
  }
}

async function prepareTarget(db, bucket) {
  const tables = await db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%'").first();
  const objects = await bucket.list({ limit: 1 });
  assertArchive(tables?.n === 0 && !objects.truncated && objects.objects.length === 0,
    'Recovery requires a new empty D1 database and an empty media bucket.');
  // Only trusted application migrations run as SQL. Never evaluate statements from a backup.
  await db.prepare("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)").run();
  for (const { name, sql } of migrationFiles()) {
    const queries = splitSql(sql).map((s) => s.trim()).filter(Boolean);
    await step('migration ' + name, () => db.batch([
      ...queries.map((query) => db.prepare(query)),
      db.prepare('INSERT INTO d1_migrations(name) VALUES (?)').bind(name),
    ]));
  }
  // The target was blank. These are only built-in defaults from the trusted migrations.
  await db.batch(clearSeeds.map((table) => db.prepare('DELETE FROM ' + table)));
}

async function populate(db, data) {
  for (const table of tables) {
    const records = data[table];
    if (!records.length) continue;
    // validateData already derived these names from the current SQLite schema.
    const fields = Object.keys(records[0]);
    const sql = `INSERT INTO ${table} (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`;
    const size = table === 'selection_submissions' ? 2 : 25;
    for (let index = 0; index < records.length; index += size) {
      await db.batch(records.slice(index, index + size).map((record) =>
        db.prepare(sql).bind(...insertValues(table, record, fields))));
    }
  }
  if (data.site_settings[0].gallery_directory_enabled === 0) await db.prepare(hideDirectory).run();
}

export async function restoreArchive(directory, { db, bucket }, progress = () => {}) {
  const { data, manifest, objects } = await verifyArchive(directory, { rotateGrants: true });
  await step('initializing the local database', () => prepareTarget(db, bucket));
  for (const [index, item] of objects.entries()) {
    // A single item is bounded by the import limit. Check the bytes again to
    // prevent a changed local file being used between verification and upload.
    const bytes = await readFile(objectPath(directory, item));
    assertArchive(bytes.length === item.byte_size && digest(bytes) === item.checksum_sha256, 'An object changed during restore.');
    const written = await step('copying media', () => bucket.put(item.storage_key, bytes, {
      onlyIf: { etagDoesNotMatch: '*' }, sha256: item.checksum_sha256,
      httpMetadata: { contentType: item.content_type }, customMetadata: { checksumSha256: item.checksum_sha256 },
    }));
    assertArchive(written?.size === item.byte_size, 'The new bucket did not accept the exact media object.');
    progress(index + 1, objects.length);
  }
  await step('importing the verified rows', () => populate(db, data));
  const source = localReader(db, bucket);
  const restored = await step('reading the restored database', () => readSnapshot(source));
  assertArchive(dataHash(restored) === dataHash(data), 'Restored studio comparison failed.');
  const fk = await source.query('PRAGMA foreign_key_check');
  const counters = await db.prepare(`SELECT
    (SELECT value FROM usage_counters WHERE key='storage_bytes') AS bytes,
    (SELECT COUNT(*) FROM sessions) AS sessions, (SELECT COUNT(*) FROM faces) AS faces,
    (SELECT COUNT(*) FROM face_partitions) AS partitions`).first();
  assertArchive(!fk.length && counters?.sessions === 0 && counters.faces === 0 &&
    counters.partitions === 0 && counters.bytes === manifest.bytes, 'Integrity, storage or isolation check failed.');
  await step('verifying restored media', () => verifyRestoredMedia(source, objects));
  return { ...manifest, restoredAt: new Date().toISOString(), galleries: data.events.length, photos: data.photos.length,
    submissions: data.selection_submissions.length, grantsRotated: data.event_credentials.length };
}

export function persistence(directory) {
  return { resourcePersistencePath: join(directory, 'v3'), d1Databases: ['DB'], r2Buckets: ['MEDIA_BUCKET'] };
}

/** Private local storage only. No account credentials, network routes or remote writes. */
export async function restoreLocal(archive, destination, progress) {
  const dir = await privateDestination(destination);
  const runtime = new Miniflare(convertV4MiniflareOptions({
    ...persistence(dir), host: '127.0.0.1', port: 0, cf: false,
    modules: true, script: 'export default {fetch(){return new Response(null, {status:404})}}',
  }));
  try {
    const db = await runtime.getD1Database('DB');
    const bucket = await runtime.getR2Bucket('MEDIA_BUCKET');
    const result = await restoreArchive(archive, { db, bucket }, progress);
    await writeFile(join(dir, 'restored.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return result;
  } finally { await runtime.dispose(); }
}
