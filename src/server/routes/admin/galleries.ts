import { galleryStatistics } from '../../repositories/galleryActivity';
import { cancelImports } from '../../repositories/importLifecycle';
import { Hono } from 'hono';

import { ApiException } from '../../../shared/errors/ApiError';
import { forReader } from '../../http/responseFormat';
import { PreviousAdminGalleries, PreviousAdminGallery } from '../../../shared/schemas/previous';
import { EventSchema } from '../../../shared/schemas/event';
import {
  AdminCoverPhotoQuerySchema,
  AdminCoverPhotosSchema,
  AdminFavoritePhotosQuerySchema,
  AdminFavoritePhotosSchema,
  ReplacePhotoRequestSchema,
  ReplacePhotoResponseSchema,
  AdminOriginalsStatusSchema,
  AdminEventCursorSchema,
  AdminEventListSchema,
  AdminEventListQuerySchema,
  AdminEventSchema,
  AdminGalleryViewResponseSchema,
  CreateEventRequestSchema,
  DeleteGalleryRequestSchema,
  DeleteGalleryResponseSchema,
  UpdateEventRequestSchema,
} from '../../../shared/schemas/gallery';
import { IdSchema, LIGHTROOM_COUNT, LIGHTROOM_BYTES, LightroomQuerySchema, LightroomSnapshotSchema } from '../../../shared/schemas';
import type { AppEnv } from '../../types';
import { eventGrantCookie, isAuthPepper } from '../../auth';
import { applyCachePolicy } from '../../middleware/cacheHeaders';
import { discardReplacement, ownerPhoto, replacementColumns, replacementJoin } from '../../repositories/pendingReplacement';
import type { ReplacementRow } from '../../repositories/pendingReplacement';
import { FACE_INDEX_LEASE_MS, ORDINARY_GALLERY_PHOTO } from '../../repositories/publicationRepository';
import { faceSearchConfigured } from '../../services/faceCapability';
import { downloadName } from '../../services/mediaNames';
import { edgeExecutionContext, galleryCachePurgeStatement, tryImmediateGalleryCachePurge } from '../../services/galleryCachePurge';
import { hashEventPassword } from '../public/credentials';
import { eventFromRow, findEvent, isEventAvailable } from '../public/data';
import { galleryDeadline } from '../../../shared/galleryLifecycle';
import type { EventRow } from '../public/data';

function requireAdmin(context: { get(name: 'auth'): AppEnv['Variables']['auth'] }): void {
  if (!context.get('auth').admin) throw new ApiException('ADMIN_AUTH_REQUIRED', 'errors.adminAuthRequired', 401);
}

async function requirePublicGalleryOption(database: D1Database): Promise<void> {
  const site = await database.prepare('SELECT gallery_directory_enabled FROM site_settings WHERE id = 1')
    .first<{ gallery_directory_enabled: number }>();
  if (site?.gallery_directory_enabled === 0) {
    throw new ApiException('PUBLIC_GALLERIES_DISABLED', 'errors.invalidRequest', 409);
  }
}

function requiredAuthPepper(value: string | undefined): string {
  if (!isAuthPepper(value)) {
    throw new ApiException('CONFIGURATION_INVALID', 'errors.configurationInvalid', 503, {
      cause: new Error('AUTH_PEPPER is missing or too short'),
    });
  }
  return value;
}

function slugify(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 90)
    .replace(/-+$/gu, '');
  return slug || 'event';
}

async function availableSlug(database: D1Database, requested: string): Promise<string> {
  for (let suffix = 1; suffix <= 10_000; suffix += 1) {
    const candidate = suffix === 1 ? requested : `${requested.slice(0, 94)}-${suffix}`;
    const exists = await database.prepare('SELECT 1 AS found FROM events WHERE slug = ?1').bind(candidate).first();
    if (!exists) return candidate;
  }
  throw new ApiException('SLUG_UNAVAILABLE', 'errors.slugUnavailable', 409);
}

interface OriginalStatusRow { count: number; bytes: number }
interface OriginalJobRow { id: string; state: 'failed' | 'pending' | 'running' }
type AdminEventRow = EventRow & { retouch_selection_count: number; photo_count: number; storage_bytes: number };

const adminEventSelect = `SELECT e.*, (SELECT COUNT(*) FROM photos p WHERE p.event_id = e.id
  AND p.state = 'published' AND p.selected_for_retouch = 1) AS retouch_selection_count,
  (SELECT COUNT(*) FROM photos p WHERE p.event_id = e.id
    AND p.state NOT IN ('deleting', 'deleted') AND ${ORDINARY_GALLERY_PHOTO}) AS photo_count,
  (SELECT COALESCE(SUM(v.byte_size), 0) FROM photos p
    JOIN photo_variants v ON v.photo_id = p.id WHERE p.event_id = e.id) AS storage_bytes
  FROM events e`;

function adminEventFromRow(row: AdminEventRow, faceSearchAvailable?: boolean) {
  return AdminEventSchema.parse({ ...eventFromRow(row), retouchSelectionCount: row.retouch_selection_count,
    photoCount: row.photo_count, storageBytes: row.storage_bytes, faceSearchAvailable });
}

function readAdminCursor(value: string) {
  try {
    const padded = value.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
    return AdminEventCursorSchema.parse(JSON.parse(atob(padded)) as unknown);
  } catch {
    throw new ApiException('INVALID_CURSOR', 'errors.invalidCursor', 400);
  }
}

function adminCursor(row: AdminEventRow): string {
  return btoa(JSON.stringify({ startsAt: row.starts_at, id: row.id }))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

async function originalStatus(database: D1Database, eventId: string, reconcile = false) {
  // A settings cancellation can commit even if its response never reaches
  // the browser. Only a managing owner may reconcile the cancelled IDs.
  const cancelled = reconcile ? ", json_group_array(id) FILTER (WHERE state = 'cancelled') AS cancelled" : '';
  const [files, imports, job] = await Promise.all([
    database.prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(v.byte_size), 0) AS bytes FROM photo_variants v
       JOIN photos p ON p.id = v.photo_id WHERE p.event_id = ?1 AND v.variant = 'original'`,
    ).bind(eventId).first<OriginalStatusRow>(),
    database.prepare(
      `SELECT COUNT(*) FILTER (WHERE state <> 'cancelled') AS count${cancelled}
       FROM imports WHERE event_id = ?1 AND keep_originals = 1 AND state <> 'completed'`,
    ).bind(eventId).first<{ count: number; cancelled?: string }>(),
    database.prepare(
      `SELECT id, state FROM maintenance_jobs WHERE kind = 'delete_gallery_originals'
       AND json_extract(payload_json, '$.eventId') = ?1 AND state IN ('pending', 'running', 'failed')
       ORDER BY CASE state WHEN 'running' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, created_at DESC LIMIT 1`,
    ).bind(eventId).first<OriginalJobRow>(),
  ]);
  return { count: files?.count ?? 0, bytes: files?.bytes ?? 0, activeImports: imports?.count ?? 0,
    ...(reconcile && imports?.cancelled && imports.cancelled !== '[]'
      ? { cancelledImportIds: JSON.parse(imports.cancelled) as unknown } : {}),
    cleanupState: job?.state ?? 'idle', jobId: job?.id };
}

export function createAdminEventRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/galleries', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    const query = AdminEventListQuerySchema.safeParse(context.req.query());
    if (!query.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const cursor = query.data.cursor ? readAdminCursor(query.data.cursor) : null;
    const result = cursor
      ? await context.env.DB.prepare(`${adminEventSelect}
          WHERE e.starts_at < ?1 OR (e.starts_at = ?1 AND e.id > ?2)
          ORDER BY e.starts_at DESC, e.id ASC LIMIT ?3`)
        .bind(cursor.startsAt, cursor.id, query.data.limit + 1).all<AdminEventRow>()
      : await context.env.DB.prepare(`${adminEventSelect}
          ORDER BY e.starts_at DESC, e.id ASC LIMIT ?1`)
        .bind(query.data.limit + 1).all<AdminEventRow>();
    const rows = result.results.slice(0, query.data.limit);
    const last = rows.at(-1);
    const output = AdminEventListSchema.safeParse({
      events: rows.map(row => adminEventFromRow(row)),
      faceSearchAvailable: faceSearchConfigured(context.env),
      nextCursor: result.results.length > query.data.limit && last ? adminCursor(last) : null,
    });
    if (!output.success) throw new ApiException('INVALID_RESPONSE', 'errors.internal', 500);
    return context.json(forReader(context, output.data, PreviousAdminGalleries));
  });

  routes.get('/galleries/:eventId', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    if (!eventId.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const row = await context.env.DB.prepare(`${adminEventSelect} WHERE e.id = ?1`)
      .bind(eventId.data).first<AdminEventRow>();
    if (!row) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    return context.json(forReader(context, adminEventFromRow(row, faceSearchConfigured(context.env)), PreviousAdminGallery));
  });

  routes.get('/galleries/:eventId/statistics', async (context) => {
    applyCachePolicy(context, 'admin');
    requireAdmin(context);
    if (context.get('auth').admin?.access !== 'manage') throw new ApiException('DEMO_READ_ONLY', 'errors.demoReadOnly', 403);
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    if (!eventId.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const stats = await galleryStatistics(context.env.DB, eventId.data);
    if (!stats) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    return context.json(stats);
  });

  routes.post('/galleries/:eventId/view', async (context) => {
    const admin = context.get('auth').admin;
    if (!admin) throw new ApiException('ADMIN_AUTH_REQUIRED', 'errors.adminAuthRequired', 401);
    if (admin.access !== 'manage') throw new ApiException('DEMO_READ_ONLY', 'errors.demoReadOnly', 403);
    applyCachePolicy(context, 'admin');
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    if (!eventId.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, eventId.data);
    if (!event || !isEventAvailable(event)) {
      throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    }
    if (event.access === 'protected') {
      const secret = requiredAuthPepper(context.env.AUTH_PEPPER);
      const credential = await context.env.DB.prepare(
        'SELECT access_version FROM event_credentials WHERE event_id = ?1',
      ).bind(event.id).first<{ access_version: number }>();
      if (!credential || !Number.isSafeInteger(credential.access_version) || credential.access_version < 1) {
        throw new ApiException('EVENT_PASSWORD_UNAVAILABLE', 'errors.serviceUnavailable', 503);
      }
      context.header('Set-Cookie', await eventGrantCookie(
        { eventId: event.id, accessVersion: credential.access_version }, secret, context.env.SESSION_TTL_H,
      ));
    }
    return context.json(AdminGalleryViewResponseSchema.parse({ slug: event.slug }));
  });

  routes.get('/galleries/:eventId/originals', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    if (!eventId.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, eventId.data);
    if (!event || event.deletingAt) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    const owner = context.get('auth').admin?.access === 'manage';
    return context.json(AdminOriginalsStatusSchema.parse(await originalStatus(context.env.DB, event.id, owner)));
  });

  routes.post('/galleries/:eventId/originals/cleanup', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    if (!eventId.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, eventId.data);
    if (!event || event.deletingAt) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    if (event.allowDownloads && event.keepOriginals) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 409);
    const status = await originalStatus(context.env.DB, event.id);
    if (status.activeImports > 0) throw new ApiException('IMPORT_IN_PROGRESS', 'errors.invalidRequest', 409);
    if (status.count === 0 || status.cleanupState === 'pending' || status.cleanupState === 'running') {
      return context.json(AdminOriginalsStatusSchema.parse(status));
    }
    const now = new Date().toISOString();
    // Let already-streaming uploads settle before the first D1-derived R2 sweep.
    const availableAt = new Date(Date.parse(now) + 5 * 60_000).toISOString();
    if (status.cleanupState === 'failed' && status.jobId) {
      await context.env.DB.prepare(
        `UPDATE maintenance_jobs SET state = 'pending', attempts = 0, last_error = NULL,
         available_at = ?2, updated_at = ?2 WHERE id = ?1 AND state = 'failed'`,
      ).bind(status.jobId, now).run();
    } else {
      await context.env.DB.prepare(
        `INSERT OR IGNORE INTO maintenance_jobs
         (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
         VALUES (?1, 'delete_gallery_originals', 'pending', ?2, ?3, 0, ?4, ?5, ?5)`,
      ).bind(crypto.randomUUID(), JSON.stringify({ eventId: event.id }),
        `delete-gallery-originals:${event.id}:${crypto.randomUUID()}`, availableAt, now).run();
    }
    return context.json(AdminOriginalsStatusSchema.parse(await originalStatus(context.env.DB, event.id)), 202);
  });

  routes.post('/galleries/:eventId/originals/abandon-imports', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    if (!eventId.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, eventId.data);
    if (!event || event.deletingAt) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    if (event.allowDownloads && event.keepOriginals) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 409);
    const cancelledImportIds = await cancelImports(context.env.DB, { originalEventId: event.id }, new Date().toISOString());
    return context.json(AdminOriginalsStatusSchema.parse({ ...await originalStatus(context.env.DB, event.id), cancelledImportIds }));
  });

  routes.get('/galleries/:eventId/cover-photos', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    const query = AdminCoverPhotoQuerySchema.safeParse(context.req.query());
    if (!eventId.success || !query.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, eventId.data);
    if (!event || event.deletingAt) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    const rows = await context.env.DB.prepare(
      `SELECT p.id, p.filename, ${replacementColumns} FROM photos p
       ${replacementJoin}
       JOIN photo_variants v ON v.photo_id = p.id AND v.variant = 'thumb'
       WHERE p.event_id = ?1 AND p.state IN ('variants_ready', 'published') AND ${ORDINARY_GALLERY_PHOTO}
       ORDER BY p.sort_key, p.id LIMIT 49 OFFSET ?2`,
    ).bind(event.id, query.data.offset).all<ReplacementRow>();
    const manager = context.get('auth').admin?.access === 'manage';
    const photos = rows.results.slice(0, 48).map((photo) => ownerPhoto(event.id, photo, manager, event.access === 'protected'));
    const cleanup = query.data.offset === 0 ? await context.env.DB.prepare(
      `SELECT COUNT(*) FILTER (WHERE p.state = 'deleting' AND j.state IN ('pending', 'running')) AS pending,
              COUNT(*) FILTER (WHERE p.state = 'deleting' AND (j.state IS NULL OR j.state NOT IN ('pending', 'running'))) AS failed,
              COUNT(*) FILTER (WHERE p.state = 'deleted') AS completed
         FROM photos p JOIN imports i ON i.id = p.import_id AND i.event_id = p.event_id
         LEFT JOIN maintenance_jobs j ON j.idempotency_key = 'delete-photo:' || p.id
        WHERE p.event_id = ?1 AND p.state IN ('deleting', 'deleted')
          AND i.replacement_photo_id IS NULL AND i.state IN ('completed', 'cancelled')`,
    ).bind(event.id).first<{ pending: number; failed: number; completed: number }>() : null;
    return context.json(AdminCoverPhotosSchema.parse({
      photos,
      ...(cleanup ? { cleanup } : {}),
      nextOffset: rows.results.length > 48 ? query.data.offset + 48 : null,
    }));
  });

  routes.get('/galleries/:eventId/cover-photos/:photoId', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    const photoId = IdSchema.safeParse(context.req.param('photoId'));
    if (!eventId.success || !photoId.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const variant = await context.env.DB.prepare(
      `SELECT v.storage_key, v.content_type FROM photos p
       JOIN events e ON e.id = p.event_id
       JOIN photo_variants v ON v.photo_id = p.id AND v.variant = 'thumb'
       WHERE e.id = ?1 AND p.id = ?2 AND e.deleting_at IS NULL
         AND p.state IN ('variants_ready', 'published')
         AND (${ORDINARY_GALLERY_PHOTO} OR (?3 = 1 AND p.state = 'variants_ready' AND EXISTS (
           SELECT 1 FROM imports i JOIN photos target ON target.id = i.replacement_photo_id AND target.event_id = e.id
           WHERE i.id = p.import_id AND i.event_id = e.id AND target.state = 'published'
             AND i.state = 'completed' AND i.replacement_applied_at IS NULL
         )))`,
    ).bind(eventId.data, photoId.data, Number(context.get('auth').admin?.access === 'manage')).first<{ storage_key: string; content_type: string }>();
    if (!variant) throw new ApiException('PHOTO_NOT_FOUND', 'errors.photoNotFound', 404);
    const object = await context.env.MEDIA_BUCKET.get(variant.storage_key);
    if (!object) throw new ApiException('MEDIA_NOT_FOUND', 'errors.mediaNotFound', 404);
    return new Response(object.body, { headers: {
      'Cache-Control': 'no-store',
      'Content-Type': variant.content_type,
      'X-Content-Type-Options': 'nosniff',
    } });
  });

  routes.get('/galleries/:eventId/selections/lightroom', async (context) => {
    applyCachePolicy(context, 'admin');
    requireAdmin(context);
    if (context.get('auth').admin?.access !== 'manage') throw new ApiException('DEMO_READ_ONLY', 'errors.demoReadOnly', 403);
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    const query = LightroomQuerySchema.safeParse(context.req.query());
    if (!eventId.success || !query.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const { view } = query.data;
    const column = view === 'favorites' ? 'liked' : 'selected_for_retouch';
    // One SQLite snapshot for the access fence, size check and ordered names.
    // On overflow only the summary crosses the D1 boundary. Do not aggregate
    // names into a single JSON value, which could exceed D1's per-row limit.
    const { results } = await context.env.DB.prepare(
      `WITH chosen AS (
         SELECT id, sort_key, filename FROM photos
         WHERE event_id = ?1 AND state = 'published' AND ${column} = 1
         ORDER BY sort_key, id LIMIT ?2
       ), totals AS (
         SELECT COUNT(*) AS n, SUM(length(CAST(filename AS BLOB)) + 1) AS bytes FROM chosen
       )
       SELECT e.slug, t.n, p.filename FROM events e CROSS JOIN totals t
       LEFT JOIN chosen p ON t.n <= ?3 AND t.bytes <= ?4
       WHERE e.id = ?1 AND e.access = 'protected' AND e.deleting_at IS NULL
       ORDER BY p.sort_key, p.id`,
    ).bind(eventId.data, LIGHTROOM_COUNT + 1, LIGHTROOM_COUNT, LIGHTROOM_BYTES)
      .all<{ slug: string; n: number; filename: string | null }>();
    const first = results[0];
    if (!first) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    if (first.n === 0) throw new ApiException('SELECTION_CHANGED', 'errors.invalidRequest', 409);
    if (first.n > LIGHTROOM_COUNT || first.filename === null) throw new ApiException('SELECTION_TOO_LARGE', 'errors.invalidRequest', 413);
    const snapshot = LightroomSnapshotSchema.safeParse({
      eventId: eventId.data, slug: first.slug, view, names: results.map(row => row.filename),
    });
    if (results.length !== first.n || !snapshot.success) throw new ApiException('INVALID_SELECTION', 'errors.invalidRequest', 422);
    return context.json(snapshot.data);
  });

  routes.get('/galleries/:eventId/selections', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    const query = AdminFavoritePhotosQuerySchema.safeParse(context.req.query());
    if (!eventId.success || !query.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, eventId.data);
    if (!event || event.deletingAt || event.access !== 'protected') throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    const selectionColumn = query.data.view === 'favorites' ? 'liked' : 'selected_for_retouch';
    const [count, rows] = await Promise.all([
      context.env.DB.prepare(`SELECT COUNT(*) AS total FROM photos WHERE event_id = ?1 AND state = 'published' AND ${selectionColumn} = 1`)
        .bind(event.id).first<{ total: number }>(),
      context.env.DB.prepare(
        `SELECT p.id, p.filename, ${replacementColumns},
           (SELECT v.storage_key FROM photo_variants v WHERE v.photo_id = p.id LIMIT 1) AS sample_storage_key
         FROM photos p ${replacementJoin}
         WHERE p.event_id = ?1 AND p.state = 'published' AND p.${selectionColumn} = 1
         ORDER BY p.sort_key, p.id LIMIT 49 OFFSET ?2`,
      ).bind(event.id, query.data.offset).all<ReplacementRow & { sample_storage_key: string | null }>(),
    ]);
    const manager = context.get('auth').admin?.access === 'manage';
    const photos = rows.results.slice(0, 48).map((photo) => ({
      ...ownerPhoto(event.id, photo, manager, true), eventId: event.id, revision: photo.revision,
      downloadUrl: `/api/v1/admin/galleries/${encodeURIComponent(event.id)}/photos/${encodeURIComponent(photo.id)}/download`,
      pendingImportId: manager && photo.staged_id ? photo.pending_import_id : null,
      replaceable: photo.sample_storage_key?.startsWith(`events/${event.id}/photos/`) ?? false,
    }));
    return context.json(AdminFavoritePhotosSchema.parse({
      photos, total: count?.total ?? 0, nextOffset: rows.results.length > 48 ? query.data.offset + 48 : null,
    }));
  });

  routes.get('/galleries/:eventId/photos/:photoId/download', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    if (context.get('auth').admin?.access !== 'manage') throw new ApiException('DEMO_READ_ONLY', 'errors.demoReadOnly', 403);
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    const photoId = IdSchema.safeParse(context.req.param('photoId'));
    if (!eventId.success || !photoId.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const media = await context.env.DB.prepare(
      `SELECT p.filename, v.storage_key, v.content_type FROM photos p
       JOIN events e ON e.id = p.event_id
       JOIN photo_variants v ON v.photo_id = p.id
       WHERE e.id = ?1 AND p.id = ?2 AND e.deleting_at IS NULL
         AND e.access = 'protected' AND p.state = 'published' AND (p.selected_for_retouch = 1 OR p.liked = 1)
         AND v.variant IN ('original', 'download', 'large', 'medium', 'small', 'thumb')
       ORDER BY CASE v.variant WHEN 'original' THEN 0 WHEN 'download' THEN 1
         WHEN 'large' THEN 2 WHEN 'medium' THEN 3 WHEN 'small' THEN 4 ELSE 5 END
       LIMIT 1`,
    ).bind(eventId.data, photoId.data).first<{ filename: string; storage_key: string; content_type: string }>();
    if (!media) throw new ApiException('PHOTO_NOT_FOUND', 'errors.photoNotFound', 404);
    const object = await context.env.MEDIA_BUCKET.get(media.storage_key);
    if (!object) throw new ApiException('MEDIA_NOT_FOUND', 'errors.mediaNotFound', 404);
    return new Response(object.body, { headers: {
      'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="${downloadName(media.filename, media.content_type)}"`,
      'Content-Length': String(object.size),
      'Content-Type': media.content_type,
      'X-Content-Type-Options': 'nosniff',
    } });
  });

  routes.post('/galleries/:eventId/photos/:photoId/replace', async (context) => {
    requireAdmin(context);
    if (context.get('auth').admin?.access !== 'manage') throw new ApiException('DEMO_READ_ONLY', 'errors.demoReadOnly', 403);
    applyCachePolicy(context, 'admin');
    const eventId = IdSchema.safeParse(context.req.param('eventId'));
    const photoId = IdSchema.safeParse(context.req.param('photoId'));
    const input = ReplacePhotoRequestSchema.safeParse(await context.req.json().catch(() => null));
    if (!eventId.success || !photoId.success || !input.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, eventId.data);
    const { review, importId } = input.data;
    if (review?.action === 'discard' && event && !event.deletingAt) {
      if (!await discardReplacement(context.env.DB, event.id, photoId.data, importId, review)) {
        throw new ApiException('PHOTO_REPLACEMENT_STALE', 'errors.invalidRequest', 409);
      }
      return context.json(ReplacePhotoResponseSchema.parse({ photoId: photoId.data, revision: review.expectedRevision }));
    }
    if (!event || event.deletingAt || event.access !== 'protected') throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    const target = await context.env.DB.prepare(
      "SELECT id, revision, face_state FROM photos WHERE id = ?1 AND event_id = ?2 AND state = 'published' AND selected_for_retouch = 1",
    ).bind(photoId.data, event.id).first<{ id: string; revision: number; face_state: string }>();
    if (!target) throw new ApiException('PHOTO_NOT_FOUND', 'errors.photoNotFound', 404);
    const imported = await context.env.DB.prepare(
      'SELECT replacement_photo_id, replacement_applied_at, state, total_photos FROM imports WHERE id = ?1 AND event_id = ?2',
    ).bind(importId, event.id).first<{ replacement_photo_id: string | null; replacement_applied_at: string | null; state: string; total_photos: number }>();
    if (!imported || imported.replacement_photo_id !== target.id || imported.total_photos !== 1) {
      throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 409);
    }
    if (imported.replacement_applied_at) {
      return context.json(ReplacePhotoResponseSchema.parse({ photoId: target.id, revision: target.revision }));
    }
    if (imported.state !== 'completed' || target.face_state === 'indexing') {
      throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 409);
    }
    const staleBefore = new Date(Date.now() - FACE_INDEX_LEASE_MS).toISOString();
    const staged = await context.env.DB.prepare(
      `SELECT id, filename, content_type, width, height FROM photos
       WHERE import_id = ?1 AND event_id = ?2 AND state = 'variants_ready'
         AND (face_state <> 'indexing' OR updated_at <= ?3)
         AND EXISTS (SELECT 1 FROM photo_variants WHERE photo_id = photos.id AND variant = 'thumb') LIMIT 1`,
    ).bind(importId, event.id, staleBefore).first<{ id: string; filename: string; content_type: string; width: number; height: number }>();
    if (!staged || (review && (review.stagedPhotoId !== staged.id || review.expectedRevision !== target.revision))) {
      throw new ApiException('PHOTO_REPLACEMENT_STALE', 'errors.invalidRequest', 409);
    }
    const oldVariants = await context.env.DB.prepare('SELECT storage_key FROM photo_variants WHERE photo_id = ?1')
      .bind(target.id).all<{ storage_key: string }>();
    if (oldVariants.results.length === 0) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 409);
    if (!oldVariants.results.every((variant) => variant.storage_key.startsWith(`events/${event.id}/photos/`))) {
      throw new ApiException('PHOTO_NOT_REPLACEABLE', 'errors.invalidRequest', 409);
    }
    const now = new Date().toISOString();
    const cleanupAfter = new Date(Date.parse(now) + 5 * 60_000).toISOString();
    try {
      await context.env.DB.batch([
      // D1 batch is transactional. The NOT NULL payload guard aborts the entire
      // swap if another request changed this photo after our preflight read.
      context.env.DB.prepare(
        `INSERT INTO maintenance_jobs
          (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
         VALUES (?1, 'delete_replaced_media', 'pending',
           CASE WHEN EXISTS (
             SELECT 1 FROM photos p JOIN events e ON e.id = p.event_id
             JOIN imports i ON i.event_id = e.id
             JOIN photos staged ON staged.event_id = e.id AND staged.import_id = i.id
             WHERE staged.id = ?9 AND staged.state = 'variants_ready'
               AND (staged.face_state <> 'indexing' OR staged.updated_at <= ?10)
               AND e.access = 'protected' AND p.id = ?2 AND p.revision = ?3 AND p.state = 'published' AND p.selected_for_retouch = 1
               AND p.face_state != 'indexing' AND e.deleting_at IS NULL
               AND i.id = ?4 AND i.replacement_photo_id = p.id
               AND i.replacement_applied_at IS NULL AND i.state = 'completed'
           ) THEN ?5 ELSE NULL END,
           ?6, 0, ?7, ?8, ?8)`,
      ).bind(crypto.randomUUID(), target.id, target.revision, importId,
        JSON.stringify({ eventId: event.id, photoId: target.id, revision: target.revision,
          storageKeys: oldVariants.results.map((row) => row.storage_key) }),
        `replace-photo:${target.id}:${target.revision}`, cleanupAfter, now, staged.id, staleBefore),
      context.env.DB.prepare('DELETE FROM photo_variants WHERE photo_id = ?1').bind(target.id),
      context.env.DB.prepare('UPDATE photo_variants SET photo_id = ?1 WHERE photo_id = ?2').bind(target.id, staged.id),
      context.env.DB.prepare(
        `UPDATE photos SET filename = ?1, content_type = ?2, width = ?3, height = ?4,
         source_sha256 = NULL, revision = revision + 1, updated_at = ?5
         WHERE id = ?6 AND revision = ?7 AND state = 'published'`,
      ).bind(staged.filename, staged.content_type, staged.width, staged.height, now, target.id, target.revision),
      // An old extra publication could already have been indexed. Keep
      // those references until the provider acknowledges their deletion.
      context.env.DB.prepare(`DELETE FROM photos WHERE id = ?1 AND state = 'variants_ready'
        AND NOT EXISTS (SELECT 1 FROM faces WHERE photo_id = ?1)`).bind(staged.id),
      context.env.DB.prepare(`UPDATE photos SET state = 'deleting', face_state = 'deleting', updated_at = ?2
        WHERE id = ?1 AND state = 'variants_ready'`).bind(staged.id, now),
      context.env.DB.prepare(`INSERT INTO maintenance_jobs
        (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
        SELECT ?1, 'delete_photo_media', 'pending', json_object('eventId', event_id, 'photoId', id),
          'delete-photo:' || id, 0, ?2, ?2, ?2 FROM photos WHERE id = ?3 AND state = 'deleting'`)
        .bind(crypto.randomUUID(), now, staged.id),
      context.env.DB.prepare('UPDATE imports SET replacement_applied_at = ?2, updated_at = ?2 WHERE id = ?1').bind(importId, now),
      context.env.DB.prepare('UPDATE events SET revision = revision + 1, updated_at = ?2 WHERE id = ?1').bind(event.id, now),
      ]);
    } catch (error) {
      const current = await context.env.DB.prepare(
        'SELECT revision, state, selected_for_retouch, face_state FROM photos WHERE id = ?1 AND event_id = ?2',
      ).bind(target.id, event.id).first<{ revision: number; state: string; selected_for_retouch: number; face_state: string }>();
      const currentImport = await context.env.DB.prepare(
        'SELECT replacement_applied_at, state FROM imports WHERE id = ?1 AND event_id = ?2',
      ).bind(importId, event.id).first<{ replacement_applied_at: string | null; state: string }>();
      if (!current || current.revision !== target.revision || current.state !== 'published' ||
        current.selected_for_retouch !== 1 || current.face_state === 'indexing' || currentImport?.state !== 'completed' || currentImport.replacement_applied_at) {
        throw new ApiException('PHOTO_REPLACEMENT_STALE', 'errors.invalidRequest', 409);
      }
      throw error;
    }
    return context.json(ReplacePhotoResponseSchema.parse({ photoId: target.id, revision: target.revision + 1 }));
  });

  routes.post('/galleries', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    const input = CreateEventRequestSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success || galleryDeadline(input.data) === Number.NEGATIVE_INFINITY) {
      throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    }
    if (input.data.access === 'public') await requirePublicGalleryOption(context.env.DB);
    if (input.data.faceSearchEnabled && !faceSearchConfigured(context.env)) {
      throw new ApiException('FACE_INDEX_UNAVAILABLE', 'errors.faceSearchUnavailable', 503);
    }
    const id = crypto.randomUUID();
    const slug = await availableSlug(context.env.DB, input.data.slug ?? slugify(input.data.title));
    const now = new Date().toISOString();
    const eventStatement = context.env.DB.prepare(
      `INSERT INTO events (
        id, slug, title, description, starts_at, timezone, cover_photo_id,
        visibility, access, allow_downloads, face_search_enabled, nearby_search_enabled,
        show_photo_metadata, retouch_selection_enabled, show_on_gallery_page, keep_originals, retention_days, service,
        revision, created_at, updated_at
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, 0, ?18, ?18)`,
    ).bind(
      id, slug, input.data.title, input.data.description ?? null, input.data.startsAt,
      input.data.timezone, input.data.visibility, input.data.access,
      Number(input.data.allowDownloads), Number(input.data.faceSearchEnabled),
      Number(input.data.nearbySearchEnabled), Number(input.data.showPhotoMetadata), Number(input.data.retouchSelectionEnabled),
      Number(input.data.showOnGalleryPage), Number(input.data.keepOriginals), input.data.retentionDays, input.data.service, now,
    );
    const statements: D1PreparedStatement[] = [eventStatement];
    if (input.data.access === 'protected' && input.data.password) {
      statements.push(context.env.DB.prepare(
        'INSERT INTO event_credentials (event_id, password_hash, access_version, updated_at) VALUES (?1, ?2, 1, ?3)',
      ).bind(id, await hashEventPassword(input.data.password, requiredAuthPepper(context.env.AUTH_PEPPER)), now));
    }
    await context.env.DB.batch(statements);
    const created = await findEvent(context.env.DB, id);
    if (!created) throw new ApiException('EVENT_CREATE_FAILED', 'errors.internal', 500);
    return context.json(EventSchema.parse(created), 201);
  });

  routes.patch('/galleries/:eventId', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    const input = UpdateEventRequestSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, context.req.param('eventId'));
    if (!event) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    if (event.deletingAt) throw new ApiException('EVENT_DELETION_PENDING', 'errors.eventNotFound', 409);
    if (input.data.expectedRevision !== undefined && input.data.expectedRevision !== event.revision) {
      throw new ApiException('GALLERY_REVISION_CONFLICT', 'errors.invalidRequest', 409);
    }
    const nextFaceSearchEnabled = input.data.faceSearchEnabled ?? event.faceSearchEnabled;
    if (nextFaceSearchEnabled && !event.faceSearchEnabled) {
      if (!faceSearchConfigured(context.env)) throw new ApiException('FACE_INDEX_UNAVAILABLE', 'errors.faceSearchUnavailable', 503);
      const purging = await context.env.DB.prepare(
        `SELECT 1 FROM maintenance_jobs WHERE kind = 'purge_event_faces' AND state IN ('pending', 'running')
           AND json_extract(payload_json, '$.eventId') = ?1 LIMIT 1`,
      ).bind(event.id).first();
      if (purging) throw new ApiException('PHOTO_FACE_INDEX_UNAVAILABLE', 'errors.faceIndexBusy', 409);
    }
    const nextNearbySearchEnabled = input.data.nearbySearchEnabled ?? event.nearbySearchEnabled;
    if (nextNearbySearchEnabled && !nextFaceSearchEnabled) {
      throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    }
    const nextAllowDownloads = input.data.allowDownloads ?? event.allowDownloads;
    const nextKeepOriginals = nextAllowDownloads && (input.data.keepOriginals ?? event.keepOriginals);
    if (input.data.keepOriginals === true && !nextAllowDownloads) {
      throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    }
    if (nextKeepOriginals && (!event.keepOriginals || !event.allowDownloads)) {
      const status = await originalStatus(context.env.DB, event.id);
      if (status.cleanupState === 'pending' || status.cleanupState === 'running') {
        throw new ApiException('ORIGINAL_CLEANUP_PENDING', 'errors.invalidRequest', 409);
      }
    }
    const nextAccess = input.data.access ?? event.access;
    const nextWindow = {
      ...event,
      startsAt: input.data.startsAt ?? event.startsAt,
      retentionDays: input.data.retentionDays === undefined ? event.retentionDays : input.data.retentionDays,
    };
    if (galleryDeadline(nextWindow) === Number.NEGATIVE_INFINITY) {
      throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    }
    if (nextAccess === 'public' && (event.access !== 'public' || (!isEventAvailable(event) && isEventAvailable(nextWindow)))) {
      await requirePublicGalleryOption(context.env.DB);
    }
    const existingVersion = await context.env.DB.prepare(
      'SELECT access_version FROM event_credentials WHERE event_id = ?1',
    ).bind(event.id).first<{ access_version: number }>();
    if (nextAccess === 'protected' && !existingVersion && !input.data.password) {
      throw new ApiException('EVENT_PASSWORD_REQUIRED', 'errors.eventPasswordRequired', 400);
    }
    const columns: string[] = [];
    const values: unknown[] = [];
    const add = (column: string, value: unknown) => {
      columns.push(`${column} = ?${values.length + 1}`);
      values.push(value);
    };
    if (input.data.title !== undefined) add('title', input.data.title);
    if (input.data.description !== undefined) add('description', input.data.description);
    if (input.data.service !== undefined) add('service', input.data.service);
    if (input.data.startsAt !== undefined) add('starts_at', input.data.startsAt);
    if (input.data.timezone !== undefined) add('timezone', input.data.timezone);
    if (input.data.access !== undefined) add('access', input.data.access);
    if (input.data.allowDownloads !== undefined) add('allow_downloads', Number(input.data.allowDownloads));
    if (input.data.faceSearchEnabled !== undefined) add('face_search_enabled', Number(input.data.faceSearchEnabled));
    if (input.data.nearbySearchEnabled !== undefined) add('nearby_search_enabled', Number(input.data.nearbySearchEnabled));
    else if (input.data.faceSearchEnabled === false) add('nearby_search_enabled', 0);
    if (input.data.showPhotoMetadata !== undefined) add('show_photo_metadata', Number(input.data.showPhotoMetadata));
    if (input.data.retouchSelectionEnabled !== undefined) add('retouch_selection_enabled', Number(input.data.retouchSelectionEnabled));
    if (input.data.showOnGalleryPage !== undefined) add('show_on_gallery_page', Number(input.data.showOnGalleryPage));
    else if (event.access === 'public' && nextAccess === 'protected') add('show_on_gallery_page', 0);
    if (input.data.keepOriginals !== undefined || !nextAllowDownloads) add('keep_originals', Number(nextKeepOriginals));
    if (input.data.retentionDays !== undefined) add('retention_days', input.data.retentionDays);
    const now = new Date().toISOString();
    if (input.data.coverPhotoId !== undefined && input.data.coverPhotoId !== null) {
      const cover = await context.env.DB.prepare(
        `SELECT p.id FROM photos p JOIN photo_variants v ON v.photo_id = p.id AND v.variant = 'thumb'
         WHERE p.id = ?1 AND p.event_id = ?2 AND p.state IN ('variants_ready', 'published') AND ${ORDINARY_GALLERY_PHOTO}`,
      ).bind(input.data.coverPhotoId, event.id).first();
      if (!cover) throw new ApiException('INVALID_COVER_PHOTO', 'errors.invalidCoverPhoto', 400);
    }
    if (input.data.coverPhotoId !== undefined) {
      if (input.data.coverPhotoId === null) add('cover_photo_id', null);
      else {
        // Recheck in the write itself in case deletion won after validation.
        values.push(input.data.coverPhotoId);
        columns.push(`cover_photo_id = (SELECT p.id FROM photos p WHERE p.id = ?${values.length}
          AND p.event_id = events.id AND p.state IN ('variants_ready', 'published') AND ${ORDINARY_GALLERY_PHOTO})`);
      }
    }
    columns.push('revision = revision + 1', `updated_at = ?${values.length + 1}`);
    values.push(now);
    // The preflight above can race a second tab, even for older clients that
    // send no revision. Fence the event and its dependent writes in one batch.
    values.push(event.id, event.revision);
    const statements: D1PreparedStatement[] = [context.env.DB.prepare(
      `UPDATE events SET ${columns.join(', ')} WHERE id = ?${values.length - 1}
       AND revision = ?${values.length} AND deleting_at IS NULL`,
    ).bind(...values)];
    // changes() refers to the preceding statement on this D1 connection.
    // A lost revision race must not change the password or queue a purge.
    if (nextAccess === 'public') {
      statements.push(context.env.DB.prepare('DELETE FROM event_credentials WHERE event_id = ?1 AND changes() = 1').bind(event.id));
    } else if (input.data.password) {
      const hash = await hashEventPassword(input.data.password, requiredAuthPepper(context.env.AUTH_PEPPER));
      statements.push(existingVersion
        ? context.env.DB.prepare(
            `UPDATE event_credentials SET password_hash = ?1, access_version = access_version + 1, updated_at = ?2
             WHERE event_id = ?3 AND changes() = 1`,
          ).bind(hash, now, event.id)
        : context.env.DB.prepare(
            `INSERT INTO event_credentials (event_id, password_hash, access_version, updated_at)
             SELECT ?1, ?2, 1, ?3 WHERE changes() = 1`,
          ).bind(event.id, hash, now));
    }
    const cachePurge = event.access === 'public' && nextAccess === 'protected'
      ? galleryCachePurgeStatement(context.env.DB, event.id, now, { afterSingleWrite: true }) : null;
    if (cachePurge) statements.push(cachePurge.statement);
    const [write] = await context.env.DB.batch(statements);
    if (!write?.meta.changes) throw new ApiException('GALLERY_REVISION_CONFLICT', 'errors.invalidRequest', 409);
    if (cachePurge) {
      await tryImmediateGalleryCachePurge(context.env.DB, edgeExecutionContext(context), event.id, cachePurge.jobId, now);
    }
    const updated = await findEvent(context.env.DB, event.id);
    if (!updated) throw new ApiException('EVENT_UPDATE_FAILED', 'errors.internal', 500);
    return context.json(EventSchema.parse(updated));
  });

  routes.delete('/galleries/:eventId', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    const event = await findEvent(context.env.DB, context.req.param('eventId'));
    if (!event) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    const input = DeleteGalleryRequestSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success || input.data.confirmation !== event.title) {
      throw new ApiException('DELETE_CONFIRMATION_INVALID', 'errors.invalidRequest', 400);
    }
    const now = new Date().toISOString();
    const cleanupAfter = new Date(Date.parse(now) + 5 * 60_000).toISOString();
    const jobId = crypto.randomUUID();
    const cachePurge = event.access === 'public'
      ? galleryCachePurgeStatement(context.env.DB, event.id, now) : null;
    await context.env.DB.batch([
      context.env.DB.prepare(
        `UPDATE events
            SET offline_at = COALESCE(offline_at, ?2), deleting_at = COALESCE(deleting_at, ?2),
                revision = revision + 1, updated_at = ?2
          WHERE id = ?1`,
      ).bind(event.id, now),
      context.env.DB.prepare(
        'UPDATE event_credentials SET access_version = access_version + 1, updated_at = ?2 WHERE event_id = ?1',
      ).bind(event.id, now),
      context.env.DB.prepare(
        "UPDATE imports SET state = 'cancelled', updated_at = ?2 WHERE event_id = ?1 AND state NOT IN ('completed', 'cancelled')",
      ).bind(event.id, now),
      context.env.DB.prepare(
        "UPDATE photos SET state = 'deleting', face_state = 'deleting', updated_at = ?2 WHERE event_id = ?1 AND state != 'deleted'",
      ).bind(event.id, now),
      context.env.DB.prepare(
        `INSERT OR IGNORE INTO maintenance_jobs
          (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
         VALUES (?1, 'delete_gallery', 'pending', ?2, ?3, 0, ?4, ?5, ?5)`,
      ).bind(jobId, JSON.stringify({ eventId: event.id }), `delete-gallery:${event.id}`, cleanupAfter, now),
      ...(cachePurge ? [cachePurge.statement] : []),
    ]);
    if (cachePurge) {
      await tryImmediateGalleryCachePurge(context.env.DB, edgeExecutionContext(context), event.id, cachePurge.jobId, now);
    }
    return context.json(DeleteGalleryResponseSchema.parse({ deletionQueued: true }), 202);
  });

  return routes;
}

export function registerAdminEventRoutes(app: Hono<AppEnv>): void {
  app.route('/api/v1/admin', createAdminEventRoutes());
}
