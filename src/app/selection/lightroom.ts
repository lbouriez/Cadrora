import { SlugSchema } from '../../shared/schemas/primitives';
import { getFavoritePhotos } from '../admin/adminEventsApi';

export type LightroomKind = 'favorites' | 'retouch' | `v${number}`;
type FileName = { filename: string };
const maxCount = 10_000;

/** Private, data-only manifest. Never export notes, credentials, URLs or paths. */
export function lightroomManifest(slug: string, kind: LightroomKind, photos: readonly FileName[], language: string) {
  const names = photos.map(photo => photo.filename);
  if (!SlugSchema.safeParse(slug).success || !/^(favorites|retouch|v[1-9]\d*)$/u.test(kind)
      || !names.length || names.length > maxCount || names.some(name =>
        !name.length || name.length > 512 || /^\.{1,2}$/u.test(name) || /[\p{Cc}/\\]/u.test(name))) {
    throw new Error('Invalid Lightroom selection');
  }
  const header = ['CADRORA/1', language.startsWith('fr') ? 'fr' : 'en', slug, kind, names.length].join('\t');
  const file = [header, ...names, ''].join('\n');
  if (new TextEncoder().encode(file).length > 4_194_304) throw new Error('Lightroom selection too large');
  return file;
}

/** Open lists are paged independently of the visible thumbnails. Fail closed
 * on a changed total, a page overlap or a malformed continuation. */
export async function currentChoices(eventId: string, view: 'retouch' | 'favorites', total: number, signal: AbortSignal) {
  const items = new Map<string, FileName>();
  if (total < 1 || total > maxCount) throw new Error('Invalid selection size');
  while (items.size < total) {
    signal.throwIfAborted();
    const page = await getFavoritePhotos(eventId, items.size, view, signal);
    if (page.total !== total || !page.photos.length) throw new Error('Selection changed');
    for (const photo of page.photos) {
      if (photo.eventId !== eventId || items.has(photo.id)) throw new Error('Selection changed');
      items.set(photo.id, { filename: photo.filename });
    }
    if (items.size > total || page.nextOffset !== (items.size === total ? null : items.size)) {
      throw new Error('Selection changed');
    }
  }
  return Array.from(items.values());
}
