import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';
import { FACE_MODEL_MANIFEST } from '../../../src/shared/faceModelManifest';

export function modelHead(key: string) {
  const model = FACE_MODEL_MANIFEST.models.find(({ url }) => url === '/' + key);
  return Promise.resolve(model ? { size: model.byteSize } : null);
}

/** Real migrated SQLite for gallery route tests, including D1's bound-parameter limit. */
export function migrateGallery(sqlite: DatabaseSync, after = 0, through = Infinity) {
  for (const name of readdirSync('migrations').filter((file) => file.endsWith('.sql')).sort()) {
    const version = Number.parseInt(name, 10);
    if (version > after && version <= through) sqlite.exec(readFileSync(`migrations/${name}`, 'utf8'));
  }
}

export function galleryDatabase(through = Infinity) {
  const sqlite = new DatabaseSync(':memory:');
  migrateGallery(sqlite, 0, through);
  const bindingCounts: number[] = [];
  function prepare(sql: string) {
    let values: SQLInputValue[] = [];
    const numbered = /\?\d/u.test(sql);
    const parameters = () => Object.fromEntries(values.map((value, i) => [`?${i + 1}`, value]));
    const execute = () => {
      const query = sqlite.prepare(sql);
      const results = numbered ? query.all(parameters()) : query.all(...values);
      return { results, success: true, meta: { changes: Number(sqlite.prepare('SELECT changes() AS n').get()?.n) } };
    };
    const statement = {
      bind(...input: SQLInputValue[]) {
        bindingCounts.push(input.length);
        if (input.length > 100) throw new Error('D1 statement exceeds 100 parameters');
        values = input;
        return statement;
      },
      first: () => {
        const query = sqlite.prepare(sql);
        return Promise.resolve((numbered ? query.get(parameters()) : query.get(...values)) ?? null);
      },
      all: () => Promise.resolve(execute()),
      run: () => Promise.resolve(execute()),
      execute,
    };
    return statement;
  }
  const db = {
    prepare,
    batch(items: ReturnType<typeof prepare>[]) {
      sqlite.exec('BEGIN');
      try {
        const results = items.map((item) => item.execute());
        sqlite.exec('COMMIT');
        return Promise.resolve(results);
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;
  return { db, sqlite, bindingCounts };
}

export const startsAt = '2030-03-09T12:00:00.123-05:00';
export function seedGallery(sqlite: DatabaseSync, access: 'protected' | 'public' = 'protected') {
  sqlite.prepare(`INSERT INTO events (id, slug, title, starts_at, timezone, visibility, access,
    allow_downloads, keep_originals, face_search_enabled, nearby_search_enabled, retouch_selection_enabled,
    show_on_gallery_page, retention_days, created_at, updated_at)
    VALUES ('event-1', 'family', 'Family day', ?, 'America/Toronto', 'published', ?, 1, 1, 1, 1, 1, 1, 1, ?, ?)`)
    .run(startsAt, access, startsAt, startsAt);
  if (access === 'protected') sqlite.prepare('INSERT INTO event_credentials VALUES (?, ?, ?, ?)').run('event-1', 'synthetic', 2, startsAt);
  sqlite.prepare(`INSERT INTO imports (id, event_id, state, total_photos, completed_photos, created_at, updated_at)
    VALUES ('import-1', 'event-1', 'completed', 1, 1, ?, ?)`).run(startsAt, startsAt);
  sqlite.prepare(`INSERT INTO photos (id, event_id, import_id, filename, content_type, width, height, sort_key,
    revision, state, face_state, created_at, updated_at)
    VALUES ('photo-1', 'event-1', 'import-1', 'photo.jpg', 'image/jpeg', 640, 360, '1', 1, 'published', 'pending', ?, ?)`)
    .run(startsAt, startsAt);
  for (const variant of ['thumb', 'medium', 'large', 'original']) {
    sqlite.prepare(`INSERT INTO photo_variants (photo_id, variant, storage_key, content_type, byte_size,
      width, height, checksum_sha256, created_at) VALUES ('photo-1', ?, ?, 'image/jpeg', 1, 640, 360, ?, ?)`)
      .run(variant, `media/${variant}.jpg`, '0'.repeat(64), startsAt);
  }
}
