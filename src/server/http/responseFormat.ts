import type { Context } from 'hono';
import type { AppEnv } from '../types';
import { CURRENT_FORMAT, FORMAT_HEADER } from '../../shared/responseFormat';
import type { SiteSettings } from '../../shared/schemas/site';
import type { z } from '../../shared/zod';

/** Clients predating format negotiation use strict schemas. Select a projection
 * only after validation, authorization and expiry checks on the full record. */
export function currentFormat(context: Context<AppEnv>) {
  context.header('Vary', FORMAT_HEADER, { append: true });
  const current = context.req.header(FORMAT_HEADER) === CURRENT_FORMAT;
  context.header(FORMAT_HEADER, current ? CURRENT_FORMAT : '1');
  return current;
}

export function forReader<T, U>(context: Context<AppEnv>, validated: T, previous: z.ZodType<U>) {
  return currentFormat(context) ? validated : previous.parse(validated);
}

export function legacySite<T extends SiteSettings>(settings: T) {
  const visible = { ...settings };
  delete visible.contactCopy;
  if (!settings.homeHeroCopy) return visible;
  const { fr, en, buttons } = settings.homeHeroCopy;
  return {
    ...visible,
    homeHeroCopy: { fr, en, buttons: buttons.map(button => button.href === '#demo-gallery'
      ? { ...button, href: '#demo' as const } : button) },
  };
}
