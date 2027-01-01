import { SlugSchema } from '../../shared/schemas/primitives';
import {
  LIGHTROOM_BYTES, LIGHTROOM_COUNT, LightroomFilenameSchema, LightroomSnapshotSchema, lightroomHeader,
} from '../../shared/schemas/lightroom';
import { apiFetch } from '../apiFetch';

export type LightroomKind = 'favorites' | 'retouch' | `v${number}`;
type FileName = { filename: string };

/** Private, data-only manifest. Never export notes, credentials, URLs or paths. */
export function lightroomManifest(slug: string, kind: LightroomKind, photos: readonly FileName[], language: string) {
  const names = photos.map(photo => photo.filename);
  if (!SlugSchema.safeParse(slug).success || !/^(favorites|retouch|v[1-9]\d*)$/u.test(kind)
      || !names.length || names.length > LIGHTROOM_COUNT || names.some(name => !LightroomFilenameSchema.safeParse(name).success)) {
    throw new Error('Invalid Lightroom selection');
  }
  const file = lightroomHeader(slug, kind, names.length, language) + names.join('\n') + '\n';
  if (new TextEncoder().encode(file).length > LIGHTROOM_BYTES) throw new Error('Lightroom selection too large');
  return file;
}

export class SnapshotUnavailable extends Error {}

/** Never reconstruct a changing list from thumbnail pages, even on an old Worker. */
export async function currentChoices(eventId: string, slug: string, view: 'retouch' | 'favorites', total: number, signal: AbortSignal) {
  if (total < 1 || total > LIGHTROOM_COUNT) throw new Error('Invalid selection size');
  signal.throwIfAborted();
  const path = '/api/v1/admin/galleries/' + encodeURIComponent(eventId) + '/selections/lightroom?view=' + view;
  const response = await apiFetch(path, { credentials: 'same-origin', signal });
  if ([409, 413, 422].includes(response.status)) throw new Error('Invalid selection');
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new SnapshotUnavailable();
  const snapshot = LightroomSnapshotSchema.parse(await response.json());
  if (snapshot.eventId !== eventId || snapshot.slug !== slug || snapshot.view !== view || snapshot.names.length !== total) {
    throw new Error('Selection changed');
  }
  return snapshot.names.map(filename => ({ filename }));
}
