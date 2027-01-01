import { z } from '../zod';
import { IdSchema, SlugSchema } from './primitives';

export const LIGHTROOM_COUNT = 10_000;
export const LIGHTROOM_BYTES = 4_194_304;

export const LightroomQuerySchema = z.object({
  view: z.enum(['retouch', 'favorites']),
}).strict();

export const LightroomFilenameSchema = z.string().min(1).max(512)
  .refine(name => !/^\.{1,2}$/u.test(name) && !/[\p{Cc}/\\\p{Cs}]/u.test(name));

export function lightroomHeader(slug: string, kind: string, count: number, language: string) {
  return ['CADRORA/1', language.startsWith('fr') ? 'fr' : 'en', slug, kind, count].join('\t') + '\n';
}

export const LightroomSnapshotSchema = LightroomQuerySchema.extend({
  eventId: IdSchema,
  slug: SlugSchema,
  names: z.array(LightroomFilenameSchema).min(1).max(LIGHTROOM_COUNT),
}).strict().refine(({ slug, view, names }) => {
  // Both languages have a two-byte code and the remaining header is ASCII.
  const header = lightroomHeader(slug, view, names.length, 'en');
  return header.length + new TextEncoder().encode(names.join('\n')).length + 1 <= LIGHTROOM_BYTES;
});
