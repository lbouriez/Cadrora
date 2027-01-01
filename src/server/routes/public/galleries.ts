import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';

import { PreviousGalleries, PreviousGallery, PreviousPreview } from '../../../shared/schemas/previous';
import { CURRENT_FORMAT, FORMAT_HEADER } from '../../../shared/responseFormat';
import { optionalRead } from '../../http/optionalRead';
import { currentFormat, forReader } from '../../http/responseFormat';
import { ApiException } from '../../../shared/errors/ApiError';
import type { Event, EventGrant } from '../../../shared/schemas';
import {
  PhotoListQuerySchema,
  PhotoFavoriteRequestSchema,
  PhotoFavoriteResponseSchema,
  PhotoFavoriteParamsSchema,
  PhotoRetouchRequestSchema,
  PhotoRetouchResponseSchema,
  PublicGalleryCursorSchema,
  PublicGalleryListQuerySchema,
  ProtectedGalleryPreviewSchema,
  PublicEventListSchema,
  PublicEventSchema,
  PublicPhotoPageSchema,
  UnlockEventRequestSchema,
  UnlockEventResponseSchema,
} from '../../../shared/schemas/gallery';
import type { AppEnv } from '../../types';
import { readEventGrantToken } from '../../auth';
import { applyCachePolicy, galleryCachePolicy } from '../../middleware/cacheHeaders';
import { hasSameOrigin } from '../../middleware/adminCsrf';
import { currentAccessVersion, hasCurrentEventAccess } from './access';
import { isShowcasePrivateEventPassword, verifyEventPasswordDetailed } from './credentials';
import { galleryOpenSql, photoUpdatedAtSql } from '../../repositories/galleryLifecycle';
import { ORDINARY_IMPORT } from '../../repositories/publicationSummarySql';
import { recordGalleryActivity } from '../../repositories/galleryActivity';
import { activeFaceIndex } from '../../repositories/activeFaceIndex';
import { faceSearchConfigured, faceSearchProvider } from '../../services/faceCapability';
import { eventFromRow, findEvent, isEventAvailable, photosFromRows, toProtectedPreview, toPublicEvent } from './data';
import type { EventRow, PhotoWithVariantRow } from './data';

interface PhotoCursor {
  sortKey: string;
  id: string;
  revision: number;
}

const PhotoCursorSchema = z.object({
  sortKey: z.string().min(1).max(256),
  id: z.string().min(1).max(128),
  revision: z.number().int().nonnegative(),
});

type GalleryCursor = z.infer<typeof PublicGalleryCursorSchema>;

function encodeCursor(value: unknown): string {
  return btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function decodeCursor<T>(cursor: string, schema: z.ZodType<T>): T {
  try {
    const encoded = cursor.replaceAll('-', '+').replaceAll('_', '/');
    const parsed: unknown = JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')));
    return schema.parse(parsed);
  } catch {
    throw new ApiException('INVALID_CURSOR', 'errors.invalidCursor', 400);
  }
}

export function encodePhotoCursor(cursor: PhotoCursor): string {
  return encodeCursor(cursor);
}

export function decodePhotoCursor(cursor: string): PhotoCursor {
  return decodeCursor(cursor, PhotoCursorSchema);
}

export function encodeGalleryCursor(cursor: GalleryCursor): string {
  return encodeCursor(cursor);
}

export function decodeGalleryCursor(cursor: string): GalleryCursor {
  return decodeCursor(cursor, PublicGalleryCursorSchema);
}

function validatedJson<T, U = T>(context: Context<AppEnv>, schema: z.ZodType<T>, value: unknown, previous?: z.ZodType<U>): Response {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiException('INVALID_RESPONSE', 'errors.internal', 500);
  return context.json(previous ? forReader(context, parsed.data, previous) : parsed.data);
}

async function eventAccessError(context: Context<AppEnv>, event: Event): Promise<ApiException> {
  const tokenPresent = readEventGrantToken(context.req.header('Cookie'), event.id) !== null;
  const grant = context.get('auth').eventGrant;
  if (!tokenPresent) return new ApiException('EVENT_ACCESS_REQUIRED', 'errors.eventAccessRequired', 401);
  if (!grant) return new ApiException('EVENT_GRANT_INVALID', 'errors.eventAccessRequired', 401);
  if (grant.eventId !== event.id) return new ApiException('EVENT_ACCESS_REQUIRED', 'errors.eventAccessRequired', 401);
  const version = await currentAccessVersion(context.env.DB, event.id);
  if (version === null || grant.accessVersion !== version) {
    return new ApiException('EVENT_GRANT_STALE', 'errors.eventAccessRequired', 401);
  }
  return new ApiException('EVENT_ACCESS_REQUIRED', 'errors.eventAccessRequired', 401);
}

export interface PublicRouteServices {
  issueEventGrant?: (context: Context<AppEnv>, grant: EventGrant) => Promise<void> | void;
  verifyPassword?: (password: string, encodedHash: string) => Promise<boolean>;
}

export function createPublicEventRoutes(services: PublicRouteServices = {}): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/galleries', async (context) => {
    const input = PublicGalleryListQuerySchema.safeParse(context.req.query());
    if (!input.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const { access, limit } = input.data;
    const cursor = input.data.cursor ? decodeGalleryCursor(input.data.cursor) : null;
    if (cursor && cursor.access !== access) throw new ApiException('INVALID_CURSOR', 'errors.invalidCursor', 400);
    const site = await context.env.DB.prepare('SELECT gallery_directory_enabled FROM site_settings WHERE id = 1')
      .first<{ gallery_directory_enabled: number }>();
    if (site?.gallery_directory_enabled === 0) {
      applyCachePolicy(context, 'event-public');
      return validatedJson(context, PublicEventListSchema, { events: [], protectedGalleries: [], nextCursor: null }, PreviousGalleries);
    }
    const result = await context.env.DB.prepare(
      `SELECT e.*, cover.revision AS cover_revision FROM events e
       LEFT JOIN photos cover ON e.access = 'public' AND cover.id = e.cover_photo_id AND cover.event_id = e.id
         AND cover.state = 'published' AND EXISTS (
           SELECT 1 FROM imports i WHERE i.id = cover.import_id AND i.event_id = e.id AND i.replacement_photo_id IS NULL
         ) AND EXISTS (
           SELECT 1 FROM photo_variants v WHERE v.photo_id = cover.id AND v.variant = 'medium'
         )
       WHERE e.visibility = 'published' AND ${galleryOpenSql('e', '?5')}
         AND e.show_on_gallery_page = 1 AND (?1 = 'all' OR e.access = 'public')
         AND (?2 IS NULL OR e.starts_at < ?2 OR (e.starts_at = ?2 AND e.id > ?3))
       ORDER BY e.starts_at DESC, e.id ASC LIMIT ?4`,
    ).bind(access, cursor?.startsAt ?? null, cursor?.id ?? null, limit + 1, Date.now())
      .all<EventRow & { cover_revision: number | null }>();
    const rows = result.results.slice(0, limit);
    const last = rows.at(-1);
    applyCachePolicy(context, rows.some((row) => row.retention_days !== null) ? 'gallery-expiring' : 'event-public');
    return validatedJson(context, PublicEventListSchema, {
      events: rows.filter((row) => row.access === 'public').map((row) => toPublicEvent(eventFromRow(row), row.cover_revision)),
      protectedGalleries: rows.filter((row) => row.access === 'protected').map((row) => toProtectedPreview(eventFromRow(row))),
      nextCursor: result.results.length > limit && last
        ? encodeGalleryCursor({ access, startsAt: last.starts_at, id: last.id })
        : null,
    }, PreviousGalleries);
  });

  routes.get('/galleries/:eventId/preview', async (context) => {
    const event = await findEvent(context.env.DB, context.req.param('eventId'));
    if (!event || !isEventAvailable(event) || event.access !== 'protected') {
      throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    }
    applyCachePolicy(context, 'event-protected');
    return validatedJson(context, ProtectedGalleryPreviewSchema, toProtectedPreview(event), PreviousPreview);
  });

  routes.get('/galleries/:eventId', async (context) => {
    const event = await findEvent(context.env.DB, context.req.param('eventId'));
    if (!event || !isEventAvailable(event)) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    if (!(await hasCurrentEventAccess(context, event))) {
      applyCachePolicy(context, 'event-protected');
      throw await eventAccessError(context, event);
    }
    applyCachePolicy(context, galleryCachePolicy(event));
    const suffix = context.req.header(FORMAT_HEADER) === CURRENT_FORMAT ? '-v2' : '';
    context.header('ETag', `"event-${event.id}-${event.revision}${suffix}"`);
    context.header('X-Cadrora-Revision', String(event.revision));
    const cover = event.coverPhotoId ? await context.env.DB.prepare(
      `SELECT p.revision FROM photos p ${ORDINARY_IMPORT} JOIN photo_variants v ON v.photo_id = p.id AND v.variant = 'medium'
       WHERE p.id = ?1 AND p.event_id = ?2 AND p.state = 'published'`,
    ).bind(event.coverPhotoId, event.id).first<{ revision: number }>() : null;
    const detail = toPublicEvent(event, cover?.revision ?? null);
    if (event.faceSearchEnabled && faceSearchConfigured(context.env)) {
      applyCachePolicy(context, 'event-protected');
      const index = await optionalRead(async (signal) => {
        const active = await activeFaceIndex(context.env.DB, event.id, new Date().toISOString());
        if (!active || signal.aborted) return null;
        return (await faceSearchProvider(context.env)).populated ? active : null;
      });
      if (index && (!index.expires_at || Date.parse(index.expires_at) > Date.now())) {
        detail.faceSearchEnabled = true;
        detail.nearbySearchEnabled = event.nearbySearchEnabled;
        if (index.expires_at) detail.faceSearchExpiresAt = index.expires_at;
      }
    }
    const response = validatedJson(context, PublicEventSchema, detail, PreviousGallery);
    recordGalleryActivity(context, event.id);
    return response;
  });

  routes.post('/galleries/:eventId/unlock', async (context) => {
    const body = UnlockEventRequestSchema.safeParse(await context.req.json().catch(() => null));
    if (!body.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, context.req.param('eventId'));
    if (!event || !isEventAvailable(event)) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    if (event.access !== 'protected') throw new ApiException('EVENT_NOT_PROTECTED', 'errors.eventNotProtected', 409);
    const credential = await context.env.DB.prepare(
      'SELECT password_hash, access_version FROM event_credentials WHERE event_id = ?1',
    ).bind(event.id).first<{ password_hash: string; access_version: number }>();
    if (!credential) {
      throw new ApiException('EVENT_PASSWORD_UNAVAILABLE', 'errors.serviceUnavailable', 503);
    }
    const verification = isShowcasePrivateEventPassword(event.id, body.data.password, context.env.DEMO_SHOWCASE_ENABLED)
      ? 'valid'
      : services.verifyPassword
        ? await services.verifyPassword(body.data.password, credential.password_hash) ? 'valid' : 'mismatch'
        : await verifyEventPasswordDetailed(body.data.password, credential.password_hash, context.env.AUTH_PEPPER);
    if (verification === 'invalid-hash' || verification === 'missing-pepper' || verification === 'crypto-error') {
      throw new ApiException('EVENT_PASSWORD_UNAVAILABLE', 'errors.serviceUnavailable', 503);
    }
    if (verification !== 'valid') {
      throw new ApiException('INVALID_EVENT_PASSWORD', 'errors.invalidEventPassword', 401);
    }
    if (!services.issueEventGrant) {
      throw new ApiException('EVENT_GRANT_UNAVAILABLE', 'errors.serviceUnavailable', 503);
    }
    await services.issueEventGrant(context, { eventId: event.id, accessVersion: credential.access_version });
    applyCachePolicy(context, 'event-protected');
    return validatedJson(context, UnlockEventResponseSchema, { unlocked: true });
  });

  routes.get('/galleries/:eventId/photos', async (context) => {
    const query = PhotoListQuerySchema.safeParse(context.req.query());
    if (!query.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, context.req.param('eventId'));
    if (!event || !isEventAvailable(event)) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    if (!(await hasCurrentEventAccess(context, event))) {
      applyCachePolicy(context, 'event-protected');
      throw await eventAccessError(context, event);
    }
    applyCachePolicy(context, galleryCachePolicy(event));
    const includeTotal = !query.data.cursor && currentFormat(context);
    context.header('ETag', `"event-${event.id}-${event.revision}-photos${includeTotal ? '-v2' : ''}"`);
    context.header('X-Cadrora-Revision', String(event.revision));

    const cursor = query.data.cursor ? decodePhotoCursor(query.data.cursor) : null;
    if (cursor && cursor.revision !== event.revision) {
      throw new ApiException('STALE_CURSOR', 'errors.staleCursor', 409);
    }
    const pageSize = query.data.limit;
    const published = `FROM photos p ${ORDINARY_IMPORT} WHERE p.event_id = ?1 AND p.state = 'published'`;
    // An uncorrelated scalar count shares the first page's snapshot and keeps the ordered LIMIT.
    const countColumn = includeTotal ? `, (SELECT COUNT(*) ${published}) AS total_published` : '';
    const idsQuery = cursor
      ? context.env.DB.prepare(
          `SELECT p.id, p.sort_key ${published}
             AND (p.sort_key > ?2 OR (p.sort_key = ?2 AND p.id > ?3))
           ORDER BY p.sort_key ASC, p.id ASC LIMIT ?4`,
        ).bind(event.id, cursor.sortKey, cursor.id, pageSize + 1)
      : context.env.DB.prepare(
          `SELECT p.id, p.sort_key${countColumn} ${published}
           ORDER BY p.sort_key ASC, p.id ASC LIMIT ?2`,
        ).bind(event.id, pageSize + 1);
    const idResult = await idsQuery.all<{ id: string; sort_key: string; total_published?: number }>();
    const totalPublished = includeTotal ? idResult.results[0]?.total_published ?? 0 : undefined;
    const hasMore = idResult.results.length > pageSize;
    const pageRows = idResult.results.slice(0, pageSize);
    if (pageRows.length === 0) {
      return validatedJson(context, PublicPhotoPageSchema, {
        totalPublished,
        eventRevision: event.revision,
        photos: [],
        nextCursor: null,
      });
    }
    const placeholders = pageRows.map(() => '?').join(', ');
    const variantResult = await context.env.DB.prepare(
      `SELECT p.id, p.event_id, p.filename, p.width, p.height, p.captured_at,
              p.sort_key, p.revision, p.liked, p.selected_for_retouch, v.variant, v.content_type,
              v.width AS variant_width, v.height AS variant_height
       FROM photos p ${ORDINARY_IMPORT} JOIN photo_variants v ON v.photo_id = p.id
       WHERE p.state = 'published' AND p.id IN (${placeholders})
       ORDER BY p.sort_key ASC, p.id ASC, v.width ASC`,
    ).bind(...pageRows.map((row) => row.id)).all<PhotoWithVariantRow>();
    const photos = photosFromRows(variantResult.results, event.allowDownloads, event.keepOriginals, event.access === 'protected');
    const last = pageRows.at(-1);
    const nextCursor = hasMore && last
      ? encodePhotoCursor({ sortKey: last.sort_key, id: last.id, revision: event.revision })
      : null;
    return validatedJson(context, PublicPhotoPageSchema, {
      totalPublished,
      eventRevision: event.revision,
      photos,
      nextCursor,
    });
  });

  routes.put('/galleries/:eventId/photos/:photoId/favorite', async (context) => {
    if (!hasSameOrigin(context.req.url, context.req.header('Origin'))) {
      throw new ApiException('FAVORITE_ORIGIN_REQUIRED', 'errors.adminOriginRequired', 403);
    }
    const body = PhotoFavoriteRequestSchema.safeParse(await context.req.json().catch(() => null));
    if (!body.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const params = PhotoFavoriteParamsSchema.safeParse(context.req.param());
    if (!params.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, params.data.eventId);
    if (!event || !isEventAvailable(event) || event.access !== 'protected') {
      throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    }
    applyCachePolicy(context, 'event-protected');
    if (!(await hasCurrentEventAccess(context, event))) throw await eventAccessError(context, event);
    const accessVersion = context.get('auth').eventGrant?.accessVersion;
    if (!accessVersion) throw await eventAccessError(context, event);
    const row = await context.env.DB.prepare(
      `UPDATE photos SET liked = ?1, updated_at = ${photoUpdatedAtSql('?2')}
       WHERE id = ?3 AND event_id = ?4 AND state = 'published'
         AND EXISTS (SELECT 1 FROM event_credentials WHERE event_id = ?4 AND access_version = ?5)
         AND EXISTS (SELECT 1 FROM events WHERE id = ?4 AND access = 'protected'
           AND ${galleryOpenSql('events', '?6')})
       RETURNING liked`,
    ).bind(Number(body.data.liked), new Date().toISOString(), params.data.photoId, event.id, accessVersion, Date.now()).first<{ liked: number }>();
    if (!row) throw new ApiException('PHOTO_NOT_FOUND', 'errors.photoNotFound', 404);
    return validatedJson(context, PhotoFavoriteResponseSchema, { liked: row.liked === 1 });
  });

  routes.put('/galleries/:eventId/photos/:photoId/retouch-selection', async (context) => {
    if (!hasSameOrigin(context.req.url, context.req.header('Origin'))) {
      throw new ApiException('SELECTION_ORIGIN_REQUIRED', 'errors.adminOriginRequired', 403);
    }
    const body = PhotoRetouchRequestSchema.safeParse(await context.req.json().catch(() => null));
    const params = PhotoFavoriteParamsSchema.safeParse(context.req.param());
    if (!body.success || !params.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const event = await findEvent(context.env.DB, params.data.eventId);
    if (!event || !isEventAvailable(event) || event.access !== 'protected') {
      throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    }
    applyCachePolicy(context, 'event-protected');
    if (!(await hasCurrentEventAccess(context, event))) throw await eventAccessError(context, event);
    if (event.selectionQuota) throw new ApiException('SELECTION_CHANGED', 'errors.invalidRequest', 409);
    if (!event.retouchSelectionEnabled) throw new ApiException('RETOUCH_SELECTION_CLOSED', 'errors.invalidRequest', 409);
    const accessVersion = context.get('auth').eventGrant?.accessVersion;
    if (!accessVersion) throw await eventAccessError(context, event);
    const row = await context.env.DB.prepare(
      `UPDATE photos SET selected_for_retouch = ?1,
         selection_note = CASE WHEN selected_for_retouch = 1 AND ?1 = 1 THEN selection_note ELSE '' END,
         updated_at = ${photoUpdatedAtSql('?2')}
       WHERE id = ?3 AND event_id = ?4 AND state = 'published'
         AND EXISTS (SELECT 1 FROM event_credentials WHERE event_id = ?4 AND access_version = ?5)
         AND EXISTS (SELECT 1 FROM events WHERE id = ?4 AND access = 'protected'
           AND retouch_selection_enabled = 1 AND selection_quota IS NULL AND ${galleryOpenSql('events', '?6')})
       RETURNING selected_for_retouch`,
    ).bind(Number(body.data.selected), new Date().toISOString(), params.data.photoId, event.id, accessVersion, Date.now())
      .first<{ selected_for_retouch: number }>();
    if (!row) throw new ApiException('PHOTO_NOT_FOUND', 'errors.photoNotFound', 404);
    return validatedJson(context, PhotoRetouchResponseSchema, { selected: row.selected_for_retouch === 1 });
  });

  return routes;
}

export { currentAccessVersion };
