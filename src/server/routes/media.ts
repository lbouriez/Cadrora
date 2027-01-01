import type { Context } from 'hono';
import type { Hono } from 'hono';

import { ApiException } from '../../shared/errors/ApiError';
import { MediaParamsSchema } from '../../shared/schemas';
import { recordGalleryActivity } from '../repositories/galleryActivity';
import { D1MediaRepository } from '../repositories/mediaRepository';
import type { MediaRecord, MediaRepository } from '../repositories/mediaRepository';
import { R2StorageService } from '../services/storage';
import { readPublicMediaCache } from '../services/publicMediaCache';
import { downloadName } from '../services/mediaNames';
import type { StorageService } from '../services/storage';
import type { AppEnv } from '../types';
import { featureEnabled } from '../config/featureFlags';
import { resolveEventGrant } from '../auth/resolveEventGrant';

export interface MediaRouteDependencies {
  cache?: (context: Context<AppEnv>, requestUrl: string, eventId: string, media: MediaRecord) => Promise<Response | null>;
  repository: (context: Context<AppEnv>) => MediaRepository;
  storage: (context: Context<AppEnv>) => StorageService;
}

const defaultDependencies: MediaRouteDependencies = {
  cache: async (context, requestUrl, eventId, media) => {
    try {
      return await readPublicMediaCache(context.executionCtx, requestUrl, {
        contentType: media.contentType, eventId, storageKey: media.storageKey,
      });
    } catch {
      // An edge-cache outage must not make an otherwise authorized photo unavailable.
      // Provider messages can contain private R2 keys; log only a fixed category.
      console.warn('public_media_cache_read_failed');
      return null;
    }
  },
  repository: (context) => new D1MediaRepository(context.env.DB),
  storage: (context) => new R2StorageService(context.env.MEDIA_BUCKET),
};

export function registerMediaRoutes(
  app: Hono<AppEnv>,
  dependencies: MediaRouteDependencies = defaultDependencies,
): void {
  app.get('/media/:eventId/:photoId/:revision/:variant', async (context) => {
    const parsed = MediaParamsSchema.safeParse(context.req.param());
    if (!parsed.success) throw new ApiException('INVALID_MEDIA_PATH', 'errors.invalidMediaPath', 400);

    const media = await dependencies.repository(context).findPublishedVariant(parsed.data);
    if (!media) throw new ApiException('MEDIA_NOT_FOUND', 'errors.mediaNotFound', 404);

    if (media.access === 'protected') {
      const grant = await resolveEventGrant(context, parsed.data.eventId);
      if (
        !grant ||
        grant.eventId !== parsed.data.eventId ||
        media.accessVersion === null ||
        grant.accessVersion !== media.accessVersion
      ) {
        throw new ApiException('EVENT_ACCESS_REQUIRED', 'errors.eventAccessRequired', 403);
      }
      context.set('cachePolicy', 'media-protected');
    } else {
      context.set('cachePolicy', 'media-public');
    }

    const isDownload = parsed.data.variant === 'download' || parsed.data.variant === 'original';
    if (isDownload && !media.allowDownloads) {
      throw new ApiException('DOWNLOAD_NOT_ALLOWED', 'errors.downloadNotAllowed', 403);
    }
    if (parsed.data.variant === 'original' && !media.keepOriginals) {
      throw new ApiException('DOWNLOAD_NOT_ALLOWED', 'errors.downloadNotAllowed', 403);
    }
    if (isDownload) context.set('cachePolicy', 'media-download');
    else if (media.timed) context.set('cachePolicy', 'gallery-expiring');
    const publicCacheEnabled = featureEnabled(context.env, 'publicMediaCache');

    if (media.access === 'public' && !isDownload && publicCacheEnabled && dependencies.cache) {
      const cached = await dependencies.cache(context, context.req.url, parsed.data.eventId, media);
      if (cached?.ok) {
        const headers = new Headers(cached.headers);
        headers.set('X-Cadrora-Media-Cache', cached.headers.get('Cf-Cache-Status') ?? 'unknown');
        return new Response(cached.body, { status: cached.status, headers });
      }
      if (cached?.status === 404) throw new ApiException('MEDIA_NOT_FOUND', 'errors.mediaNotFound', 404);
    }

    const object = await dependencies.storage(context).get(media.storageKey);
    if (!object) throw new ApiException('MEDIA_NOT_FOUND', 'errors.mediaNotFound', 404);

    const headers = new Headers({
      'Content-Length': String(object.contentLength),
      'Content-Type': media.contentType,
      ETag: object.etag,
      'X-Content-Type-Options': 'nosniff',
    });
    if (media.access === 'public' && !isDownload) {
      headers.set('X-Cadrora-Media-Cache', publicCacheEnabled ? 'fallback' : 'disabled');
    }
    if (isDownload) {
      headers.set('Content-Disposition', `attachment; filename="${downloadName(media.filename, media.contentType)}"`);
    }

    const response = new Response(object.body, { headers });
    if (isDownload) recordGalleryActivity(context, parsed.data.eventId, {
      bytes: object.contentLength, original: parsed.data.variant === 'original',
    });
    return response;
  });
}
