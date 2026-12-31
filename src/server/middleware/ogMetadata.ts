import { createMiddleware } from 'hono/factory';

import startupCopy from '../../shared/i18n/publicStartup.json';
import { publicIdentity } from '../http/publicIdentity';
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
  const [event, identity] = await Promise.all([
    optionalRead(() => findEvent(context.env.DB, decodeURIComponent(match[1] ?? ''))),
    crawler ? publicIdentity(context.env) : null,
  ]);
  if (!identity) {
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
  const { language, siteName } = identity;
  context.header('X-Robots-Tag', 'noindex, nofollow');
  context.header('Content-Language', language);
  const available = event && isEventAvailable(event);
  if (!available || event.visibility !== 'published' || event.access !== 'public') {
    // Even a canonical URL or slug can identify a client.
    const name = escapeHtml(siteName ?? startupCopy[language].galleries);
    applyCachePolicy(context, 'event-protected');
    context.res = context.html(`<!doctype html><html lang="${language}"><head><meta charset="utf-8">
<meta name="robots" content="noindex,nofollow"><title>${name}</title>
<meta property="og:title" content="${name}"></head><body></body></html>`, available ? 200 : 404);
    return;
  }

  const copy = event.localizedCopy?.[language] ?? event;
  const title = copy.title;
  const description = copy.description ?? '';
  const publicOrigin = context.env.SITE_ORIGIN || new URL(context.req.url).origin;
  const canonical = new URL(`/e/${encodeURIComponent(event.slug)}`, publicOrigin).toString();
  const cover = event.coverPhotoId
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
  applyCachePolicy(context, galleryCachePolicy(event));
  if (event.retentionDays === null) context.header('Cache-Control', 'public, max-age=60, no-transform');
  context.res = context.html(`<!doctype html>
<html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><meta name="description" content="${escapeHtml(description)}">
<meta name="robots" content="noindex,nofollow"><link rel="canonical" href="${escapeHtml(canonical)}">
<meta property="og:type" content="website"><meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}"><meta property="og:url" content="${escapeHtml(canonical)}">
${image ? `<meta property="og:image" content="${escapeHtml(image)}">` : ''}
</head><body><main><h1>${escapeHtml(title)}</h1></main></body></html>`);
});
