import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

const migrations = new URL('../../migrations/', import.meta.url);
export const migrationFiles = () => readdirSync(migrations).filter((name) => /^\d+_.*\.sql$/u.test(name))
  .sort().map((name) => ({ name, sql: readFileSync(new URL(name, migrations), 'utf8') }));

// Keep a positive list. Never import a SQL script, user-provided table name,
// login, provider job, log, face partition or vector id from an archive.
export const tables = [
  'site_settings', 'site_services', 'site_service_variants',
  'portfolio_categories', 'portfolio_collections', 'portfolio_photos', 'portfolio_variants',
  'events', 'event_credentials', 'imports', 'photos', 'photo_variants', 'import_chunks', 'selection_submissions',
];
export const clearSeeds = ['site_services', 'portfolio_categories', 'site_settings'];
const row = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
const tableMap = z.object(Object.fromEntries(tables.map((name) => [name, z.array(row)]))).strict();
const media = z.object({
  storage_key: z.string().min(1).max(1024),
  content_type: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
  byte_size: z.number().int().positive().max(100 * 1024 * 1024),
  checksum_sha256: z.string().regex(/^[a-f0-9]{64}$/u),
});
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const dataHash = (data) => digest(JSON.stringify(data, (_key, value) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((name) => [name, value[name]])) : value));

// D1 also contains WITHOUT ROWID tables. Walk their real keys to avoid both
// skipped records and repeatedly scanning all prior pages on larger galleries.
const keyColumns = {
  site_service_variants: ['service_id', 'revision', 'variant'],
  portfolio_variants: ['photo_id', 'variant'],
  event_credentials: ['event_id'],
  photo_variants: ['photo_id', 'variant'],
  import_chunks: ['import_id', 'chunk_number'],
  selection_submissions: ['event_id', 'version'],
};
const primaryKey = (table) => keyColumns[table] ?? ['id'];

export class ArchiveError extends Error {}
export function assertArchive(ok, explanation) {
  if (!ok) throw new ArchiveError(explanation);
}

export function referencedObjects(data) {
  const keys = new Set();
  const galleryByPhoto = new Map(data.photos.map((item) => [item.id, item.event_id]));
  return ['photo_variants', 'portfolio_variants', 'site_service_variants'].flatMap((table) => data[table].map((entry) => {
    const result = media.safeParse(entry);
    assertArchive(result.success, 'Invalid media metadata.');
    const key = entry.storage_key;
    // A retouched image may keep the staging photo's key after replacement,
    // but it must belong to this gallery. Site assets use their own namespace.
    const prefixes = {
      photo_variants: 'events/' + galleryByPhoto.get(entry.photo_id) + '/photos/',
      portfolio_variants: 'site/portfolio/' + entry.photo_id + '/',
      site_service_variants: 'site/services/' + entry.service_id + '/' + entry.revision + '/',
    };
    assertArchive(key.startsWith(prefixes[table]) && !keys.has(key) &&
      key.split('/').every((part) => /^[a-zA-Z0-9._-]+$/u.test(part) && part !== '.' && part !== '..'),
    'Invalid, unsupported or duplicate media key.');
    keys.add(key);
    return result.data;
  }));
}

function assertReady(data) {
  assertArchive(data.site_settings.length === 1 && data.site_settings[0].id === 1, 'Missing studio settings.');
  assertArchive(data.events.every((event) => !event.deleting_at) &&
    data.photos.every((photo) => photo.state !== 'deleting') &&
    data.site_services.every((service) => service.pending_image_revision == null) &&
    data.portfolio_photos.every((photo) => photo.state !== 'pending') &&
    data.imports.every((job) => ['completed', 'cancelled'].includes(job.state)),
  'Finish or cancel imports and let pending media maintenance complete before exporting.');
  // Older Workers could leave unfinished children even after migration 057.
  // Resolve the source outbox before copying its inventory.
  const cancelled = new Set(data.imports.filter((job) => job.state === 'cancelled').map((job) => job.id));
  assertArchive(!data.photos.some((photo) => cancelled.has(photo.import_id) &&
    (photo.state === 'pending' || photo.state === 'variants_ready')),
  'Unfinished photos remain in a cancelled import. Preserve a provider backup, finish the upgrade through migration 059 and wait for scheduled cleanup.');
  const credentials = new Set(data.event_credentials.map((entry) => entry.event_id));
  assertArchive(data.events.every((gallery) => gallery.access !== 'protected' || credentials.has(gallery.id)),
    'A protected gallery has no credential. Resolve it before exporting.');
}

function safeRow(table, entry) {
  if (table === 'events') {
    entry.face_search_enabled = 0;
    entry.nearby_search_enabled = 0;
  }
  if (table === 'photos') entry.face_state = 'disabled';
  return entry;
}

export function localReader(db, bucket) {
  return {
    async query(sql, args = []) {
      const query = db.prepare(sql);
      const { results } = await (args.length ? query.bind(...args) : query).all();
      return results;
    },
    async object(key) {
      const item = await bucket.get(key);
      assertArchive(item?.body, 'Referenced media is missing.');
      return item.body;
    },
  };
}

export async function readSnapshot(source) {
  const names = new Set((await source.query("SELECT name FROM sqlite_master WHERE type='table'")).map((item) => item.name));
  // Temporary upload leases were introduced in 063. Never archive them.
  if (names.has('media_upload_reservations')) {
    const active = await source.query('SELECT 1 FROM media_upload_reservations WHERE expires_at > unixepoch() LIMIT 1');
    assertArchive(active.length === 0, 'Finish active media uploads before exporting.');
  }
  const pending = await source.query(`SELECT COUNT(*) AS n FROM maintenance_jobs
    WHERE state <> 'completed' AND kind IN ('delete_gallery','delete_photo_media','delete_gallery_originals',
      'delete_service_media','delete_portfolio_media','delete_replaced_media')`);
  assertArchive(pending.length === 1 && pending[0].n === 0, 'Finish outstanding media cleanup first.');
  const data = {};
  for (const table of tables) {
    data[table] = [];
    if (table === 'selection_submissions' && !names.has(table)) continue; // Releases 049–057
    assertArchive(names.has(table), 'The database is missing a required studio table.');
    const count = await source.query('SELECT COUNT(*) AS n FROM ' + table);
    assertArchive(count.length === 1 && Number.isSafeInteger(count[0].n) && count[0].n >= 0, 'Invalid table count.');
    const fields = primaryKey(table);
    const key = fields.join(',');
    const where = ` WHERE (${key}) > (${fields.map(() => '?').join(',')})`;
    const limit = table === 'selection_submissions' ? 4 : 100;
    let cursor = [];
    for (;;) {
      const page = await source.query(
        `SELECT * FROM ${table}${cursor.length ? where : ''} ORDER BY ${key} LIMIT ${limit}`, cursor,
      );
      assertArchive(Array.isArray(page) && page.length <= limit && data[table].length + page.length <= count[0].n,
        'Table changed or the provider repeated a D1 page.');
      for (const record of page) {
        const next = fields.map((field) => record[field]);
        assertArchive(next.every((value) => typeof value === 'string' || Number.isSafeInteger(value)) &&
          next.some((value, index) => value !== cursor[index]), 'D1 pagination is inconsistent.');
        data[table].push(safeRow(table, record));
        cursor = next;
      }
      if (page.length < limit) break;
    }
    assertArchive(count[0].n === data[table].length, 'Table changed during backup.');
  }
  assertReady(data);
  return data;
}

// Migration 030 blocks inserting *any* public gallery while the directory
// is hidden. Reproduce the supported owner order in an empty local target.
// Migration 037 then rejects an inconsistent snapshot with a live public listing.
export function insertValues(table, record, columns) {
  return columns.map((field) => table === 'site_settings' && field === 'gallery_directory_enabled' && record[field] === 0
    ? 1 : record[field]);
}
export const hideDirectory = 'UPDATE site_settings SET gallery_directory_enabled=0 WHERE id=1';

// Build a trusted local schema from the release, never from the archive. This
// also checks constraints and upgrades absent optional columns using defaults.
export function validateData(input, { rotateGrants = false } = {}) {
  const parsed = tableMap.safeParse(input);
  assertArchive(parsed.success, 'Unknown or malformed studio data.');
  const data = parsed.data;
  assertReady(data);
  const scratch = new DatabaseSync(':memory:');
  try {
    for (const migration of migrationFiles()) scratch.exec(migration.sql);
    for (const table of clearSeeds) scratch.exec('DELETE FROM ' + table);
    for (const table of tables) {
      const known = new Set(scratch.prepare('PRAGMA table_info(' + table + ')').all().map(({ name }) => name));
      const columns = Object.keys(data[table][0] ?? {});
      if (!columns.length) {
        assertArchive(!data[table].length, 'Empty record in backup.');
        continue;
      }
      assertArchive(columns.every((key) => known.has(key)), 'Unsupported column. Use the release matching the backup.');
      const insert = scratch.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`);
      for (const record of data[table]) {
        assertArchive(columns.length === Object.keys(record).length && columns.every((key) => Object.hasOwn(record, key)),
          'Inconsistent columns.');
        safeRow(table, record);
        if (rotateGrants && table === 'event_credentials') {
          assertArchive(Number.isSafeInteger(record.access_version + 1), 'Invalid access version.');
          record.access_version++;
        }
        insert.run(...insertValues(table, record, columns));
      }
    }
    // Schema creation precedes data loading. Run the trusted 059 triggers in
    // this private copy as well, before comparing or restoring an old archive.
    scratch.exec("UPDATE imports SET state = state WHERE state = 'cancelled' OR replacement_photo_id IS NOT NULL");
    // Migration 061 runs on an empty target. Its INSERT trigger splits the
    // legacy phone crop, but its one-time promotion of the exact bilingual
    // shortcut must also apply to pre-061 rows. Respect an explicit [].
    if (!Object.hasOwn(data.site_settings[0], 'home_hero_demo_buttons')) {
      scratch.exec(`UPDATE site_settings SET home_hero_demo_buttons = '[0]'
        WHERE json_valid(home_hero_copy)
          AND json_extract(home_hero_copy, '$.buttons[0].href') = '#demo'
          AND json_extract(home_hero_copy, '$.buttons[0].variant') = 'primary'
          AND json_extract(home_hero_copy, '$.buttons[0].labels.fr') = 'Ouvrir la galerie démo'
          AND json_extract(home_hero_copy, '$.buttons[0].labels.en') = 'Open demo gallery'`);
    }
    if (data.site_settings[0].gallery_directory_enabled === 0) scratch.exec(hideDirectory);
    assertArchive(!scratch.prepare('PRAGMA foreign_key_check').get(), 'Backup has broken references.');
    const normalized = Object.fromEntries(tables.map((table) =>
      [table, scratch.prepare('SELECT * FROM ' + table + ' ORDER BY ' + primaryKey(table).join(',')).all()]));
    assertReady(normalized);
    referencedObjects(normalized);
    return normalized;
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    throw new ArchiveError('Studio records are inconsistent with the trusted release schema.');
  } finally { scratch.close(); }
}
