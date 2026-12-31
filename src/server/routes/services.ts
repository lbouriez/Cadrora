import siteImages from '../../shared/siteImages.json';
import type { Context, Hono } from 'hono';

import { ApiException } from '../../shared/errors/ApiError';
import { MAX_SITE_SERVICES, SERVICE_VARIANT_WIDTHS } from '../../shared/constants';
import {
  AdminServiceCardSchema, AdminServiceCardsSchema, ServiceResetSchema,
  ServiceCardSchema, ServiceCardsSchema, ServiceCardUpdateSchema, CatalogCopySchema, ServiceCreateSchema,
  ServiceIdSchema, ServiceImageUploadHeadersSchema, ServiceVariantSchema,
  ServiceImageRevisionSchema, ServiceImageUploadResponseSchema,
  HomeHeroImageSourceSchema,
} from '../../shared/schemas';
import type { ServiceCard } from '../../shared/schemas';
import { PreviousCard, PreviousCards } from '../../shared/schemas/previous';
import { forReader } from '../http/responseFormat';
import { CURRENT_FORMAT, FORMAT_HEADER, TARIFF_IDS_HEADER } from '../../shared/responseFormat';
import { readServiceCopy, writeServiceCopy } from '../services/sessionTariffs';
import { catalogConflict, catalogUpdate, checkCatalogRevision } from '../repositories/catalogEdits';
import { NEXT_SITE_UPDATE } from './siteSettings';
import { applyCachePolicy } from '../middleware/cacheHeaders';
import { contentTypeWithoutParameters } from '../services/imageUpload';
import { writeCatalogVariant } from '../services/mediaCapacity';
import { readServiceMediaCache } from '../services/publicMediaCache';
import dimensions from '../../shared/brand-photo-dimensions.json';
import type { AppEnv } from '../types';

interface ServiceRow {
  edit_revision: number;
  id: string;
  is_builtin: number;
  sort_order: number;
  enabled: number;
  show_on_home: number;
  copy_json: string | null;
  tariff_ids: string | null;
  booking_url: string | null;
  image_revision: number;
  pending_image_revision: number | null;
  photo_alignment: string;
  mobile_photo_alignment: string | null;
  mobile_photo_focus: string | null;
}

interface VariantRow {
  service_id: string;
  revision: number;
  variant: string;
  storage_key: string;
  content_type: string;
  byte_size: number;
  width: number;
  height: number;
  checksum_sha256: string;
}

const requiredVariants = ['preview', 'small', 'medium', 'large'] as const;
const reservedOwners = ['home-hero', 'about-hero'] as const;
function isReservedOwner(id: string): id is typeof reservedOwners[number] {
  return reservedOwners.some((owner) => owner === id);
}

export async function oldImageCleanup(db: D1Database, id: string, revision: number, now: string): Promise<D1PreparedStatement[]> {
  if (revision < 1) return [];
  const rows = await db.prepare('SELECT storage_key FROM site_service_variants WHERE service_id = ? AND revision = ?')
    .bind(id, revision).all<{ storage_key: string }>();
  if (!rows.results.length) return [];
  const availableAt = new Date(Date.parse(now) + 5 * 60_000).toISOString();
  return [
    db.prepare(`INSERT INTO maintenance_jobs
      (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
      VALUES (?, 'delete_service_media', 'pending', ?, ?, 0, ?, ?, ?)`)
      .bind(crypto.randomUUID(), JSON.stringify({ serviceId: id, revision, storageKeys: rows.results.map((item) => item.storage_key) }),
        `service-media:${id}:${revision}`, availableAt, now, now),
    db.prepare('DELETE FROM site_service_variants WHERE service_id = ? AND revision = ?').bind(id, revision),
  ];
}

async function serviceRow(db: D1Database, id: string): Promise<ServiceRow | null> {
  return db.prepare('SELECT * FROM site_services WHERE id = ?').bind(id).first<ServiceRow>();
}

// Older format-2 clients also validate each tariff strictly.
function includeTariffIds(context: Context<AppEnv>) {
  context.header('Vary', TARIFF_IDS_HEADER, { append: true });
  return context.req.header(FORMAT_HEADER) === CURRENT_FORMAT && context.req.header(TARIFF_IDS_HEADER) === '1';
}

async function listServices(db: D1Database, admin = false, includeIds = false): Promise<ServiceCard[]> {
  const [cards, variants] = await Promise.all([
    db.prepare(`SELECT * FROM site_services WHERE id NOT IN ('home-hero', 'about-hero') ORDER BY sort_order, id LIMIT ${MAX_SITE_SERVICES}`).all<ServiceRow>(),
    db.prepare('SELECT service_id, revision, variant, storage_key, content_type, byte_size, width, height, checksum_sha256 FROM site_service_variants ORDER BY width').all<VariantRow>(),
  ]);
  const schema = admin ? AdminServiceCardsSchema : ServiceCardsSchema;
  return schema.parse(cards.results.map((row) => {
    const published = variants.results.filter((variant) => variant.service_id === row.id && variant.revision === row.image_revision);
    return {
      id: row.id,
      ...(admin ? { revision: row.edit_revision } : {}),
      bookingUrl: row.booking_url ?? null,
      isBuiltin: row.is_builtin === 1,
      sortOrder: row.sort_order,
      enabled: row.enabled === 1,
      showOnHome: row.show_on_home === 1,
      copy: readServiceCopy(row.copy_json, includeIds ? row.tariff_ids : null),
      imageRevision: published.length ? row.image_revision : null,
      photoAlignment: row.photo_alignment,
      mobilePhotoAlignment: row.mobile_photo_alignment,
      ...(row.mobile_photo_focus ? { mobilePhotoFocus: JSON.parse(row.mobile_photo_focus) as unknown } : {}),
      imageSources: published.map((variant) => ({
        url: `/service-media/${row.id}/${row.image_revision}/${variant.variant}`,
        width: variant.width,
        height: variant.height,
      })),
    };
  }));
}

function isPublicService(card: ServiceCard): boolean {
  return (card.enabled || card.showOnHome) && (card.isBuiltin || Boolean(card.copy && card.imageSources.length === requiredVariants.length));
}

function requireOwner(context: { get(name: 'auth'): AppEnv['Variables']['auth'] }): void {
  if (context.get('auth').admin?.access !== 'manage') {
    throw new ApiException('ADMIN_AUTH_REQUIRED', 'errors.adminAuthRequired', 403);
  }
}

function requireAdmin(context: { get(name: 'auth'): AppEnv['Variables']['auth'] }): void {
  if (!context.get('auth').admin) throw new ApiException('ADMIN_AUTH_REQUIRED', 'errors.adminAuthRequired', 403);
}

// Follow the guarded write in the same transaction. The legacy list must be nonempty.
function syncLegacyServices(db: D1Database) {
  return db.prepare(`UPDATE site_settings SET enabled_services = COALESCE(
    NULLIF((SELECT json_group_array(id) FROM (SELECT id FROM site_services
      WHERE is_builtin = 1 AND enabled = 1 AND id NOT IN ('home-hero', 'about-hero') ORDER BY sort_order, id)), '[]'),
    (SELECT json_array(id) FROM site_services WHERE is_builtin = 1 AND id NOT IN ('home-hero', 'about-hero') ORDER BY sort_order, id LIMIT 1),
    enabled_services), updated_at = ${NEXT_SITE_UPDATE} WHERE id = 1 AND changes() > 0`);
}

async function updateCard(db: D1Database, previous: ServiceRow, input: ReturnType<typeof ServiceCardUpdateSchema.parse>) {
  const { expectedRevision, copy, bookingUrl, enabled, showOnHome, photoAlignment, mobilePhotoAlignment, mobilePhotoFocus, sortOrder, swapWith } = input;
  if (previous.edit_revision !== expectedRevision) catalogConflict();
  const { id } = previous;
  let statement: D1PreparedStatement;
  if (swapWith) {
    if (swapWith.id === id || isReservedOwner(swapWith.id)) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const other = await serviceRow(db, swapWith.id);
    if (!other || other.edit_revision !== swapWith.expectedRevision) catalogConflict();
    // Check both versions in one statement before changing either position.
    statement = db.prepare(`UPDATE site_services SET sort_order = CASE WHEN id = ? THEN ? ELSE ? END,
      updated_at = ? WHERE id IN (?, ?) AND (SELECT COUNT(*) FROM site_services
        WHERE (id = ? AND edit_revision = ?) OR (id = ? AND edit_revision = ?)) = 2`)
      .bind(id, other.sort_order, previous.sort_order, new Date().toISOString(), id, other.id,
        id, expectedRevision, other.id, swapWith.expectedRevision);
  } else {
    let copyJson: string | null | undefined = copy === null ? null : undefined;
    let tariffIds: string | null | undefined = copy === null ? null : undefined;
    if (copy) {
      const lists = [copy.fr?.tariffs, copy.en?.tariffs];
      const identified = lists.some(list => list?.some(row => row.id));
      const original = readServiceCopy(previous.copy_json, identified ? previous.tariff_ids : null);
      const merged = CatalogCopySchema.safeParse({
        fr: { ...original?.fr, ...copy.fr }, en: { ...original?.en, ...copy.en },
      });
      if (!merged.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
      const stored = writeServiceCopy(original, merged.data, lists.some(list => list !== undefined));
      copyJson = stored.copy_json;
      tariffIds = stored.tariff_ids;
    }
    const visible = (enabled ?? previous.enabled) || (showOnHome ?? previous.show_on_home);
    const hasCopy = copyJson === undefined ? previous.copy_json : copyJson;
    if (visible && !previous.is_builtin && (!hasCopy || previous.image_revision === 0)) {
      throw new ApiException('SERVICE_INCOMPLETE', 'errors.invalidRequest', 409);
    }
    statement = catalogUpdate(db, 'site_services', id, expectedRevision, {
      enabled, show_on_home: showOnHome, sort_order: sortOrder, copy_json: copyJson, tariff_ids: tariffIds,
      booking_url: bookingUrl, photo_alignment: photoAlignment,
      mobile_photo_alignment: mobilePhotoFocus ? null : mobilePhotoAlignment,
      mobile_photo_focus: mobilePhotoFocus ? JSON.stringify(mobilePhotoFocus)
        : mobilePhotoFocus === null || mobilePhotoAlignment !== undefined ? null : undefined,
    });
  }
  const sync = swapWith || (previous.is_builtin && (enabled !== undefined || sortOrder !== undefined));
  const [write] = await db.batch(sync ? [statement, syncLegacyServices(db)] : [statement]);
  if (!write?.meta.changes) catalogConflict();
}

// A stale reset cannot queue or remove a photo. Read the keys inside the guarded D1 batch.
async function resetExample(db: D1Database, row: ServiceRow, expectedRevision: number) {
  if (row.edit_revision !== expectedRevision) catalogConflict();
  const now = new Date().toISOString();
  const availableAt = new Date(Date.parse(now) + 5 * 60_000).toISOString();
  const [write] = await db.batch([
    db.prepare(`UPDATE site_services SET copy_json = NULL, tariff_ids = NULL, image_revision = ?, pending_image_revision = NULL,
      photo_alignment = 'center', mobile_photo_alignment = NULL, mobile_photo_focus = NULL, booking_url = NULL, updated_at = ?
      WHERE id = ? AND is_builtin = 1 AND edit_revision = ? AND pending_image_revision IS ?`)
      .bind(row.pending_image_revision ?? row.image_revision, now, row.id, expectedRevision, row.pending_image_revision),
    db.prepare(`INSERT INTO maintenance_jobs
      (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
      SELECT CASE WHEN revision = ? THEN ? ELSE ? END, 'delete_service_media', 'pending',
        json_object('serviceId', service_id, 'revision', revision, 'storageKeys', json_group_array(storage_key)),
        'service-media:' || service_id || ':' || revision, 0, ?, ?, ?
      FROM site_service_variants WHERE changes() = 1 AND service_id = ? AND revision IN (?, ?)
      GROUP BY service_id, revision`)
      .bind(row.image_revision, crypto.randomUUID(), crypto.randomUUID(), availableAt, now, now,
        row.id, row.image_revision, row.pending_image_revision),
    db.prepare('DELETE FROM site_service_variants WHERE changes() > 0 AND service_id = ? AND revision IN (?, ?)')
      .bind(row.id, row.image_revision, row.pending_image_revision),
  ]);
  if (!write?.meta.changes) catalogConflict();
}

async function reservedImage(context: Context<AppEnv>, owner: typeof reservedOwners[number], fallback: string) {
    const variant = ServiceVariantSchema.safeParse(context.req.param('variant'));
    if (!variant.success) throw new ApiException('INVALID_MEDIA_PATH', 'errors.invalidMediaPath', 400);
    applyCachePolicy(context, 'media-public');
    const enabledColumn = owner === 'home-hero' ? 'home_hero_image_enabled' : 'about_image_enabled';
    const row = await context.env.DB.prepare(
      `SELECT v.storage_key, v.content_type, v.byte_size, v.checksum_sha256, v.revision
       FROM site_service_variants v JOIN site_services s ON s.id = v.service_id
       JOIN site_settings settings ON settings.id = 1
       WHERE v.service_id = ? AND v.variant = ? AND v.revision = s.image_revision
         AND settings.${enabledColumn} = 1
         ${owner === 'about-hero' ? 'AND settings.about_enabled = 1' : ''}`,
    ).bind(owner, variant.data).first<VariantRow>().catch(() => null);
    if (row) {
      let response: Response | null = null;
      try {
        const versionedUrl = new URL(`/service-media/${owner}/${row.revision}/${variant.data}`, context.req.url).toString();
        response = await readServiceMediaCache(context.executionCtx, versionedUrl, {
          contentType: row.content_type, serviceId: owner, revision: row.revision, storageKey: row.storage_key,
        });
      } catch { /* R2 remains the source if the edge cache is unavailable. */ }
      if (!response?.ok) {
        const object = await context.env.MEDIA_BUCKET.get(row.storage_key);
        if (!object) throw new ApiException('MEDIA_NOT_FOUND', 'errors.mediaNotFound', 404);
        response = new Response(object.body, { headers: {
          'Content-Length': String(object.size), 'Content-Type': row.content_type,
          ETag: object.httpEtag, 'X-Content-Type-Options': 'nosniff',
        } });
      }
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'public, max-age=60, must-revalidate');
      return new Response(response.body, { status: response.status, headers });
    }
    const photo = dimensions[fallback as keyof typeof dimensions];
    // Compiled brand assets retain the original responsive widths. Owner uploads
    // use the newer marketing recipe; /api/v1/site exposes their recorded widths.
    const width = { preview: 320, small: 640, medium: 960, large: 1280 }[variant.data];
    const basename = fallback.startsWith('/brand/') && fallback.endsWith('.webp')
      ? fallback.slice('/brand/'.length, -'.webp'.length) : null;
    const path = photo && basename && width < photo.width
      ? `/brand/responsive/${basename}-${width}.webp` : fallback;
    const asset = await context.env.ASSETS.fetch(new Request(new URL(path, context.req.url)));
    const headers = new Headers(asset.headers);
    headers.set('Cache-Control', 'public, max-age=60, must-revalidate');
    return new Response(asset.body, { status: asset.status, headers });
}

export function registerServiceRoutes(app: Hono<AppEnv>): void {
  app.get('/home-hero-image/:variant', async (context) => {
    const source = HomeHeroImageSourceSchema.safeParse(context.req.query('source'));
    const variant = ServiceVariantSchema.safeParse(context.req.param('variant'));
    if (!source.success || !variant.success) throw new ApiException('INVALID_MEDIA_PATH', 'errors.invalidMediaPath', 400);
    if (source.data === 'first-session') {
      // Resolve the same owner-controlled order and publication rules as Home.
      // Redirects are not cached: a new order/photo revision must win immediately.
      const first = (await listServices(context.env.DB)).find(card => card.showOnHome && isPublicService(card));
      const photo = first?.imageSources.find(image => image.url.endsWith(`/${variant.data}`));
      if (photo) {
        context.header('Cache-Control', 'no-store');
        return context.redirect(photo.url, 302);
      }
    }
    return reservedImage(context, 'home-hero', context.env.SITE_HERO_IMAGE_URL || '/brand/demo-hero.webp');
  });
  app.get('/about-hero-image/:variant', (context) => reservedImage(context, 'about-hero', siteImages.about));

  app.get('/service-media/:id/:revision/:variant', async (context) => {
    const id = ServiceIdSchema.safeParse(context.req.param('id'));
    const variant = ServiceVariantSchema.safeParse(context.req.param('variant'));
    const revision = Number(context.req.param('revision'));
    if (!id.success || !variant.success || !Number.isSafeInteger(revision) || revision < 1) {
      throw new ApiException('INVALID_MEDIA_PATH', 'errors.invalidMediaPath', 400);
    }
    const row = await context.env.DB.prepare(
      `SELECT v.service_id, v.revision, v.variant, v.storage_key, v.content_type, v.byte_size,
              v.width, v.height, v.checksum_sha256
       FROM site_service_variants v JOIN site_services s ON s.id = v.service_id
       JOIN site_settings settings ON settings.id = 1
       WHERE v.service_id = ? AND v.revision = ? AND v.variant = ? AND s.image_revision = v.revision
         AND (v.service_id != 'about-hero' OR (settings.about_enabled = 1 AND settings.about_image_enabled = 1))
         AND (v.service_id != 'home-hero' OR settings.home_hero_image_enabled = 1)`,
    ).bind(id.data, revision, variant.data).first<VariantRow>();
    if (!row) throw new ApiException('MEDIA_NOT_FOUND', 'errors.mediaNotFound', 404);
    applyCachePolicy(context, 'media-public');
    try {
      const cached = await readServiceMediaCache(context.executionCtx, context.req.url, {
        contentType: row.content_type, serviceId: id.data, revision, storageKey: row.storage_key,
      });
      if (cached?.ok) return new Response(cached.body, { status: cached.status, headers: cached.headers });
    } catch {
      // An edge-cache failure cannot take a published marketing image offline.
    }
    const object = await context.env.MEDIA_BUCKET.get(row.storage_key);
    if (!object) throw new ApiException('MEDIA_NOT_FOUND', 'errors.mediaNotFound', 404);
    return new Response(object.body, { headers: {
      'Content-Length': String(object.size), 'Content-Type': row.content_type,
      ETag: object.httpEtag, 'X-Content-Type-Options': 'nosniff',
    } });
  });

  app.get('/api/v1/services', async (context) => {
    applyCachePolicy(context, 'event-public');
    const cards = await listServices(context.env.DB, false, includeTariffIds(context));
    return context.json(forReader(context, ServiceCardsSchema.parse(cards.filter(isPublicService)), PreviousCards));
  });

  app.get('/api/v1/admin/services', async (context) => {
    requireAdmin(context);
    applyCachePolicy(context, 'admin');
    return context.json(forReader(context, AdminServiceCardsSchema.parse(await listServices(context.env.DB, true, includeTariffIds(context))), PreviousCards));
  });

  app.post('/api/v1/admin/services', async (context) => {
    requireOwner(context);
    applyCachePolicy(context, 'admin');
    const input = ServiceCreateSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const count = await context.env.DB.prepare("SELECT COUNT(*) AS value FROM site_services WHERE id NOT IN ('home-hero', 'about-hero')").first<{ value: number }>();
    if ((count?.value ?? 0) >= MAX_SITE_SERVICES) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 409);
    const order = await context.env.DB.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS value FROM site_services WHERE id NOT IN ('home-hero', 'about-hero')").first<{ value: number }>();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const { bookingUrl, ...copy } = input.data;
    await context.env.DB.prepare(
      'INSERT INTO site_services (id, is_builtin, sort_order, enabled, show_on_home, copy_json, booking_url, created_at, updated_at) VALUES (?, 0, ?, 0, 0, ?, ?, ?, ?)',
    ).bind(id, order?.value ?? 0, JSON.stringify(copy), bookingUrl ?? null, now, now).run();
    const card = (await listServices(context.env.DB, true, includeTariffIds(context))).find((item) => item.id === id);
    if (!card) throw new ApiException('SERVICE_NOT_FOUND', 'errors.routeNotFound', 500);
    return context.json(forReader(context, AdminServiceCardSchema.parse(card), PreviousCard), 201);
  });

  app.patch('/api/v1/admin/services/:id', async (context) => {
    requireOwner(context);
    applyCachePolicy(context, 'admin');
    const id = ServiceIdSchema.safeParse(context.req.param('id'));
    const body: unknown = await context.req.json().catch(() => null);
    checkCatalogRevision(body);
    const input = ServiceCardUpdateSchema.safeParse(body);
    if (!id.success || !input.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const previous = await serviceRow(context.env.DB, id.data);
    if (!previous) throw new ApiException('SERVICE_NOT_FOUND', 'errors.routeNotFound', 404);
    if (isReservedOwner(id.data)) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    await updateCard(context.env.DB, previous, input.data);
    const card = (await listServices(context.env.DB, true, includeTariffIds(context))).find((item) => item.id === id.data);
    if (!card) throw new ApiException('SERVICE_NOT_FOUND', 'errors.routeNotFound', 500);
    return context.json(forReader(context, AdminServiceCardSchema.parse(card), PreviousCard));
  });

  app.post('/api/v1/admin/services/:id/reset', async (context) => {
    requireOwner(context);
    applyCachePolicy(context, 'admin');
    const id = ServiceIdSchema.safeParse(context.req.param('id'));
    if (!id.success || isReservedOwner(id.data)) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const row = await serviceRow(context.env.DB, id.data);
    if (!row || row.is_builtin !== 1) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const input = ServiceResetSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success) throw new ApiException('CATALOG_REVISION_REQUIRED', 'errors.invalidRequest', 409);
    await resetExample(context.env.DB, row, input.data.expectedRevision);
    const card = (await listServices(context.env.DB, true, includeTariffIds(context))).find((item) => item.id === id.data);
    if (!card) throw new ApiException('SERVICE_NOT_FOUND', 'errors.routeNotFound', 500);
    return context.json(forReader(context, AdminServiceCardSchema.parse(card), PreviousCard));
  });

  app.post('/api/v1/admin/services/:id/image-revision', async (context) => {
    requireOwner(context);
    applyCachePolicy(context, 'admin');
    const id = ServiceIdSchema.safeParse(context.req.param('id'));
    if (!id.success) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const row = await serviceRow(context.env.DB, id.data);
    if (!row) throw new ApiException('SERVICE_NOT_FOUND', 'errors.routeNotFound', 404);
    const revision = (row.pending_image_revision ?? row.image_revision) + 1;
    const now = new Date().toISOString();
    await context.env.DB.batch([
      ...await oldImageCleanup(context.env.DB, id.data, row.pending_image_revision ?? 0, now),
      context.env.DB.prepare('UPDATE site_services SET pending_image_revision = ?, updated_at = ? WHERE id = ? AND pending_image_revision IS ?')
        .bind(revision, now, id.data, row.pending_image_revision),
    ]);
    return context.json(ServiceImageRevisionSchema.parse({ revision }));
  });

  app.put('/api/v1/admin/services/:id/image/:revision/:variant', async (context) => {
    requireOwner(context);
    applyCachePolicy(context, 'admin');
    const id = ServiceIdSchema.safeParse(context.req.param('id'));
    const variant = ServiceVariantSchema.safeParse(context.req.param('variant'));
    const revision = Number(context.req.param('revision'));
    const headers = ServiceImageUploadHeadersSchema.safeParse({
      byteSize: context.req.header('X-Cadrora-Byte-Size'),
      checksumSha256: context.req.header('X-Cadrora-Checksum-Sha256'),
      contentType: contentTypeWithoutParameters(context.req.header('Content-Type')),
      height: context.req.header('X-Cadrora-Height'),
      width: context.req.header('X-Cadrora-Width'),
    });
    if (!id.success || !variant.success || !headers.success || !Number.isSafeInteger(revision)) {
      throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    }
    if (headers.data.width > SERVICE_VARIANT_WIDTHS[variant.data]) {
      throw new ApiException('INVALID_VARIANT_MEDIA', 'errors.invalidVariantMedia', 422);
    }
    if (isReservedOwner(id.data) && headers.data.width !== SERVICE_VARIANT_WIDTHS[variant.data]) {
      throw new ApiException('INVALID_VARIANT_MEDIA', 'errors.invalidVariantMedia', 422);
    }
    const row = await serviceRow(context.env.DB, id.data);
    if (!row || row.pending_image_revision !== revision) throw new ApiException('SERVICE_NOT_FOUND', 'errors.routeNotFound', 404);
    const existing = context.env.DB.prepare('SELECT * FROM site_service_variants WHERE service_id = ? AND revision = ? AND variant = ?')
      .bind(id.data, revision, variant.data);
    const extension = headers.data.contentType === 'image/webp' ? 'webp' : 'jpg';
    const key = `site/services/${id.data}/${revision}/${variant.data}.${extension}`;
    const now = new Date().toISOString();
    const insert = context.env.DB.prepare(
      `INSERT INTO site_service_variants
       (service_id, revision, variant, storage_key, content_type, byte_size, width, height, checksum_sha256, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE changes() = 1 AND EXISTS (SELECT 1 FROM site_services WHERE id = ? AND pending_image_revision = ?)
       ON CONFLICT(service_id, revision, variant) DO NOTHING`,
    ).bind(id.data, revision, variant.data, key, headers.data.contentType, headers.data.byteSize,
      headers.data.width, headers.data.height, headers.data.checksumSha256, now, id.data, revision);
    await writeCatalogVariant(context.env, context.req.raw, key, headers.data, existing, insert, 'SERVICE_NOT_FOUND');
    return context.json(ServiceImageUploadResponseSchema.parse({ variant: variant.data }));
  });

  app.post('/api/v1/admin/services/:id/image/:revision/publish', async (context) => {
    requireOwner(context);
    applyCachePolicy(context, 'admin');
    const id = ServiceIdSchema.safeParse(context.req.param('id'));
    const revision = Number(context.req.param('revision'));
    if (!id.success || !Number.isSafeInteger(revision)) throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
    const row = await serviceRow(context.env.DB, id.data);
    if (!row || row.pending_image_revision !== revision) throw new ApiException('SERVICE_NOT_FOUND', 'errors.routeNotFound', 404);
    const variants = await context.env.DB.prepare('SELECT variant FROM site_service_variants WHERE service_id = ? AND revision = ?')
      .bind(id.data, revision).all<{ variant: string }>();
    const names = new Set(variants.results.map((item) => item.variant));
    if (!requiredVariants.every((name) => names.has(name))) throw new ApiException('VARIANTS_INCOMPLETE', 'errors.variantsIncomplete', 409);
    const dimensions = await context.env.DB.prepare('SELECT variant, width, height, storage_key, byte_size, checksum_sha256 FROM site_service_variants WHERE service_id = ? AND revision = ?')
      .bind(id.data, revision).all<Pick<VariantRow, 'variant' | 'width' | 'height' | 'storage_key' | 'byte_size' | 'checksum_sha256'>>();
    const ordered = requiredVariants.map((name) => dimensions.results.find((item) => item.variant === name));
    if (ordered.some((item, index) => !item || (index > 0 && item.width < (ordered[index - 1]?.width ?? 0)))) {
      throw new ApiException('INVALID_VARIANT_MEDIA', 'errors.invalidVariantMedia', 422);
    }
    const objects = await Promise.all(ordered.map((item) => context.env.MEDIA_BUCKET.head(item!.storage_key)));
    if (objects.some((object, index) => !object || object.size !== ordered[index]?.byte_size ||
      object.customMetadata?.checksumSha256 !== ordered[index]?.checksum_sha256)) {
      throw new ApiException('VARIANTS_INCOMPLETE', 'errors.variantsIncomplete', 409);
    }
    const now = new Date().toISOString();
    await context.env.DB.batch([
      ...await oldImageCleanup(context.env.DB, id.data, row.image_revision, now),
      context.env.DB.prepare('UPDATE site_services SET image_revision = ?, pending_image_revision = NULL, updated_at = ? WHERE id = ? AND pending_image_revision = ?')
        .bind(revision, now, id.data, revision),
      ...(id.data === 'home-hero' ? [context.env.DB.prepare(`UPDATE site_settings SET home_hero_image_enabled = 1, updated_at = ${NEXT_SITE_UPDATE}
        WHERE id = 1 AND EXISTS (SELECT 1 FROM site_services WHERE id = 'home-hero' AND image_revision = ?)`)
        .bind(revision)] : []),
      ...(id.data === 'about-hero' ? [context.env.DB.prepare(`UPDATE site_settings SET about_image_enabled = 1, updated_at = ${NEXT_SITE_UPDATE}
        WHERE id = 1 AND EXISTS (SELECT 1 FROM site_services WHERE id = 'about-hero' AND image_revision = ?)`)
        .bind(revision)] : []),
    ]);
    if (isReservedOwner(id.data)) return context.json(ServiceImageRevisionSchema.parse({ revision }));
    const card = (await listServices(context.env.DB, false, includeTariffIds(context))).find((item) => item.id === id.data);
    if (!card) throw new ApiException('SERVICE_NOT_FOUND', 'errors.routeNotFound', 500);
    return context.json(forReader(context, ServiceCardSchema.parse(card), PreviousCard));
  });
}
