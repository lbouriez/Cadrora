import { useInfiniteQuery } from '@tanstack/react-query';

import type { ProtectedGalleryPreview, PublicEvent } from '../../shared/schemas/gallery';
import { useDeadlineClock } from '../useDeadlineClock';
import { getPublicGalleryIndex } from './api';

/** Keep cards, empty states and navigation on the same side of a cached deadline. */
export function useAvailableGalleries(events: PublicEvent[], previews: ProtectedGalleryPreview[] = []) {
  const deadline = (gallery: PublicEvent | ProtectedGalleryPreview) =>
    gallery.accessEndsAt ? Date.parse(gallery.accessEndsAt) : null;
  const now = useDeadlineClock([...events.map(deadline), ...previews.map(deadline)]);
  const available = (gallery: PublicEvent | ProtectedGalleryPreview) => (deadline(gallery) ?? Infinity) > now;
  return { publicGalleries: events.filter(available), protectedGalleries: previews.filter(available) };
}

/** Navigation shares the paginated cache, including publication and withdrawal invalidations. */
export function useGalleryDirectory(enabled = true) {
  const events = useInfiniteQuery({
    queryKey: ['public-gallery-index'],
    queryFn: ({ pageParam }) => getPublicGalleryIndex(pageParam ?? undefined),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled, staleTime: 60_000, retry: false,
  });
  const available = useAvailableGalleries(
    events.data?.pages.flatMap((page) => page.events) ?? [],
    events.data?.pages.flatMap((page) => page.protectedGalleries) ?? [],
  );
  return { events, ...available };
}
