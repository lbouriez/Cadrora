import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

const folder = 'demo/seed/parks';
const timestamp = '2027-01-01T16:00:00.000Z';
const digest = data => createHash('sha256').update(data).digest('hex');
const literal = value => typeof value === 'number' ? String(value) : "'" + value.replaceAll("'", "''") + "'";
const copy = {
  fr: { title: 'Parcs en lumière', description: 'Des canyons de l’Utah aux glaciers d’Alaska, parcourez les parcs américains à travers 500 photographies du National Park Service.' },
  en: { title: 'Parks in light', description: 'From Utah’s canyons to Alaska’s glaciers, explore American parks through 500 photographs from the National Park Service.' },
};
export const parkPrefix = 'events/demo-parks/photos/park-';

export async function readParkCatalog() {
  const entries = JSON.parse(await readFile(join(folder, 'catalog.json'), 'utf8'));
  if (!Array.isArray(entries) || entries.length !== 500 ||
      entries.some((item, i) => item.id !== String(i + 1).padStart(3, '0') ||
        !/^[a-f0-9]{64}$/u.test(item.sha256) || !item.area || !item.credit ||
        !item.source.startsWith('https://commons.wikimedia.org/wiki/File:')) ||
      new Set(entries.map(item => item.sha256)).size !== 500 ||
      new Set(entries.map(item => item.source)).size !== 500) throw new Error('Invalid 500-photo showcase inventory.');
  return entries;
}

export function parkPhotoId(item) {
  return 'park-' + item.id + '-' + item.sha256.slice(0, 16);
}

export async function parkVariants(item) {
  const input = await readFile(join(folder, item.id + '.webp'));
  if (digest(input) !== item.sha256) throw new Error('Unexpected park image bytes for ' + item.id);
  const { width, height, format } = await sharp(input).metadata();
  if (format !== 'webp' || width < 600 || height < 400) throw new Error('Invalid park image ' + item.id);
  const photoId = parkPhotoId(item);
  const variants = [];
  for (const [variant, target, quality] of [['thumb', 480, 63], ['small', Math.min(960, Math.floor(width * 0.8)), 71], ['medium', width, 0]]) {
    const { data, info } = variant === 'medium' ? { data: input, info: { width, height } }
      : await sharp(input).resize({ width: target, withoutEnlargement: true })
        .webp({ quality, effort: 3 }).toBuffer({ resolveWithObject: true });
    variants.push({ photoId, variant, key: 'events/demo-parks/photos/' + photoId + '/1/' + variant + '.webp',
      width: info.width, height: info.height, size: data.length, sha256: digest(data), data });
  }
  return variants;
}

function insertBatches(table, columns, rows) {
  const statements = [];
  for (let i = 0; i < rows.length; i += 80) {
    const values = rows.slice(i, i + 80).map(row => '(' + row.map(literal).join(',') + ')');
    statements.push('INSERT INTO ' + table + '(' + columns + ') VALUES\n' + values.join(',\n') + ';');
  }
  return statements;
}

// Fresh showcase only. The release checks the identity before upload and never
// upserts into an owner's gallery. D1 file imports roll back on any collision.
export async function buildParkSeed(catalog = null) {
  const entries = catalog ?? await readParkCatalog();
  const photos = [];
  const uploads = [];
  for (const item of entries) {
    const variants = await parkVariants(item);
    const medium = variants[2];
    photos.push([medium.photoId, 'demo-parks', 'demo-parks-import', item.id + ' - ' + item.area + '.webp',
      'image/webp', medium.width, medium.height, item.id, 1, 'published', 'disabled', timestamp, timestamp]);
    uploads.push(...variants);
  }
  const sql = [
    ...insertBatches('events', 'id,slug,title,description,localized_copy,service,starts_at,timezone,visibility,access,revision,created_at,updated_at', [
      ['demo-parks', 'parcs-500', copy.fr.title, copy.fr.description, JSON.stringify(copy), 'other', timestamp,
        'America/Denver', 'draft', 'public', 1, timestamp, timestamp],
    ]),
    ...insertBatches('imports', 'id,event_id,state,total_photos,completed_photos,created_at,updated_at', [
      ['demo-parks-import', 'demo-parks', 'completed', 500, 500, timestamp, timestamp],
    ]),
    ...insertBatches('photos', 'id,event_id,import_id,filename,content_type,width,height,sort_key,revision,state,face_state,created_at,updated_at', photos),
    ...insertBatches('photo_variants', 'photo_id,variant,storage_key,content_type,byte_size,width,height,checksum_sha256,created_at',
      uploads.map(v => [v.photoId, v.variant, v.key, 'image/webp', v.size, v.width, v.height, v.sha256, timestamp])),
    "UPDATE events SET visibility='published',cover_photo_id=" + literal(photos[11][0]) +
      " WHERE id='demo-parks' AND visibility='draft' AND (SELECT count(*) FROM photos WHERE event_id='demo-parks')=500;",
  ].join('\n');
  return { uploads, sql };
}

export const parkStatusSql = `SELECT
  (SELECT COUNT(*) FROM events WHERE id='demo-parks' OR slug='parcs-500') AS occupied,
  (SELECT COUNT(*) FROM events e JOIN imports i ON i.event_id=e.id
   WHERE e.id='demo-parks' AND e.slug='parcs-500' AND i.id='demo-parks-import'
     AND e.deleting_at IS NULL AND e.offline_at IS NULL AND e.access='public' AND e.visibility='published') AS active,
  ((SELECT COUNT(*) FROM maintenance_jobs WHERE idempotency_key='delete-gallery:demo-parks') +
   (SELECT COUNT(*) FROM site_settings WHERE id=1 AND gallery_directory_enabled=0)) AS retired,
  (SELECT COUNT(*) FROM photos WHERE event_id='demo-parks' AND import_id='demo-parks-import' AND revision=1 AND state='published') AS photos,
  (SELECT COUNT(*) FROM photo_variants v JOIN photos p ON p.id=v.photo_id WHERE p.event_id='demo-parks' AND v.storage_key LIKE 'events/demo-parks/photos/park-%') AS variants`;

export function parkState(row) {
  if (!row || ['occupied','active','retired','photos','variants'].some(key => !Number.isSafeInteger(row[key]))) {
    throw new Error('Unverified D1 showcase gallery state.');
  }
  if (row.retired) return 'preserve';
  if (!row.occupied) return 'create';
  if (!row.active || row.photos !== 500 || row.variants !== 1500) return 'preserve';
  return 'installed';
}

export async function seedParkGallery({ execute, synchronize }) {
  const status = async () => {
    const result = await execute(['--command', parkStatusSql, '--json']);
    if (result?.[0]?.success !== true || result[0].results?.length !== 1) throw new Error('Could not inspect the parks gallery.');
    return parkState(result[0].results[0]);
  };
  const state = await status();
  if (state === 'preserve') {
    process.stdout.write('Parks gallery changed or retired by its owner. Preserving existing records.\n');
    return;
  }
  const catalog = await readParkCatalog();
  if (state === 'installed') {
    const records = await execute(['--command', `SELECT v.storage_key AS key,v.byte_size AS size,v.checksum_sha256 AS sha256
      FROM photo_variants v JOIN photos p ON p.id=v.photo_id WHERE p.event_id='demo-parks'`, '--json']);
    if (records?.[0]?.success !== true || records[0].results?.length !== 1500) throw new Error('Unverified parks variant inventory.');
    await synchronize(catalog, records[0].results);
    return;
  }
  const { uploads, sql } = await buildParkSeed(catalog);
  await synchronize(catalog, uploads);
  if (await status() !== 'create') throw new Error('Showcase target changed during upload. Recheck before retrying.');
  const file = '.artifacts/demo/parks.sql';
  await mkdir('.artifacts/demo', { recursive: true });
  await writeFile(file, sql + '\n', 'utf8');
  await execute(['--file', file]);
  if (await status() !== 'installed') throw new Error('Incomplete parks gallery. Inspect the D1 import.');
}
