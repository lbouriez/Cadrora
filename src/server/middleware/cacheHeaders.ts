import { createMiddleware } from 'hono/factory';

import { immutableAssetPolicy, isHashedAsset } from '../http/assetCache';

import type { Context } from 'hono';

import type { AppEnv, CachePolicy } from '../types';
import type { Event } from '../../shared/schemas/event';

export function galleryCachePolicy(event: Pick<Event, 'access' | 'retentionDays'>): CachePolicy {
  if (event.retentionDays !== null) return 'gallery-expiring';
  return event.access === 'public' ? 'event-public' : 'event-protected';
}

export const CACHE_CONTROL_BY_POLICY: Record<CachePolicy, string> = {
  admin: 'no-store',
  asset: immutableAssetPolicy,
  'event-protected': 'private, no-store',
  'event-public': 'public, max-age=60',
  'gallery-expiring': 'private, no-store',
  'media-protected': 'private, max-age=3600',
  'media-public': 'public, max-age=60, must-revalidate',
  'media-download': 'private, no-store',
};

export function applyCachePolicy(context: Context<AppEnv>, policy: CachePolicy): void {
  context.set('cachePolicy', policy);
  context.header('Cache-Control', CACHE_CONTROL_BY_POLICY[policy]);
}

export const cacheHeaders = createMiddleware<AppEnv>(async (context, next) => {
  await next();

  const policy = context.get('cachePolicy');
  if (policy) {
    applyCachePolicy(context, policy);
    return;
  }

  if (context.req.path.startsWith('/api/v1/admin/')) {
    context.header('Cache-Control', CACHE_CONTROL_BY_POLICY.admin);
  } else if (isHashedAsset(context.req.path)) {
    context.header('Cache-Control', CACHE_CONTROL_BY_POLICY.asset);
  } else if (context.req.path.startsWith('/api/') || context.req.path.startsWith('/media/') || context.req.path.startsWith('/service-media/') || context.req.path.startsWith('/portfolio-media/') || context.req.path.startsWith('/home-hero-image/') || context.req.path.startsWith('/about-hero-image/')) {
    // Unknown or missing event classification is always private/fail-closed.
    context.header('Cache-Control', 'private, no-store');
  }
});
