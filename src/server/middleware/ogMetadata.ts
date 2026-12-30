import { createMiddleware } from 'hono/factory';

import { findEvent, isEventAvailable } from '../routes/public/data';
import type { AppEnv } from '../types';
import { optionalRead } from '../http/optionalRead';
import { unavailableDocument } from '../http/unavailableDocument';
import { applyCachePolicy, galleryCachePolicy } from './cacheHeaders';

const EVENT_PATH = /^\/e\/([^/]+)(?:\/photo\/[^/]+|\/find)?\/?$/u;
const CRAWLER_USER_AGENT = /bot|crawler|facebookexternalhit|linkedinbot|slackbot|twitterbot|whatsapp|discordbot/iu;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export const ogMetadata = createMiddleware<AppEnv>(async (context, next) => {
  const match = EVENT_PATH.exec(context.req.path);
  const userAgent = context.req.header('User-Agent') ?? '';
  if (!match) {
    await next();
    return;
  }

  const crawler = CRAWLER_USER_AGENT.test(userAgent);
  const event = await optionalRead(() => findEvent(context.env.DB, decodeURIComponent(match[1] ?? '')));
  if (!crawler) {
    // The generic SPA shell contains no gallery data. Its authenticated API reads
    // remain mandatory even when this optional early rejection cannot resolve.
    if (event && !isEventAvailable(event)) {
      context.res = await unavailableDocument(context, 404);
      return;
    }
    if (event && event.retentionDays !== null) applyCachePolicy(context, 'gallery-expiring');
    await next();
    return;
  }
  if (!event || !isEventAvailable(event)) {
    applyCachePolicy(context, 'event-protected');
    context.header('X-Robots-Tag', 'noindex, nofollow');
    context.res = context.html('<!doctype html><html lang="fr"><head><meta name="robots" content="noindex,nofollow"><title>Cadrora</title></head><body></body></html>', 404);
    return;
  }

  const publicPreview = event.visibility === 'published' && event.access === 'public';
  const title = publicPreview ? event.title : 'Cadrora';
  const description = publicPreview ? (event.description ?? '') : '';
  const robots = 'noindex,nofollow';
  const publicOrigin = context.env.SITE_ORIGIN || new URL(context.req.url).origin;
  const canonical = new URL(`/e/${encodeURIComponent(event.slug)}`, publicOrigin).toString();
  const cover = publicPreview && event.coverPhotoId
    ? await context.env.DB.prepare(
        "SELECT revision FROM photos WHERE id = ?1 AND event_id = ?2 AND state = 'published' LIMIT 1",
      ).bind(event.coverPhotoId, event.id).first<{ revision: number }>()
    : null;
  const image = cover && event.coverPhotoId
    ? new URL(
        `/media/${encodeURIComponent(event.id)}/${encodeURIComponent(event.coverPhotoId)}/${cover.revision}/large`,
        publicOrigin,
      ).toString()
    : null;
  applyCachePolicy(context, publicPreview ? galleryCachePolicy(event) : 'event-protected');
  if (publicPreview && event.retentionDays === null) context.header('Cache-Control', 'public, max-age=60, no-transform');
  context.header('X-Robots-Tag', 'noindex, nofollow');
  context.res = context.html(`<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><meta name="description" content="${escapeHtml(description)}">
<meta name="robots" content="${robots}"><link rel="canonical" href="${escapeHtml(canonical)}">
<meta property="og:type" content="website"><meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}"><meta property="og:url" content="${escapeHtml(canonical)}">
${image ? `<meta property="og:image" content="${escapeHtml(image)}">` : ''}
</head><body><main><h1>${escapeHtml(title)}</h1></main></body></html>`);
});
