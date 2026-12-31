import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { getPublicPhotos } from './api';
import { retryPublicGalleryRead } from './galleryErrors';

/** Metadata and photos start in parallel. Reconcile at most once per newer
 * gallery revision, even if a cache serves an older page or the retry fails. */
export function useGalleryPhotos(slug: string, revision: number | undefined) {
  const photos = useInfiniteQuery({
    queryKey: ['public-photos', slug],
    queryFn: ({ pageParam }) => getPublicPhotos(slug, pageParam ?? undefined),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: slug.length > 0,
    retry: retryPublicGalleryRead,
  });
  const attempted = useRef<{ slug: string; revision: number } | null>(null);
  const loaded = photos.data?.pages[0]?.eventRevision;
  const { isFetching, isError, refetch } = photos;
  useEffect(() => {
    if (revision === undefined || loaded === undefined || loaded >= revision || isFetching || isError) return;
    if (attempted.current?.slug === slug && attempted.current.revision === revision) return;
    attempted.current = { slug, revision };
    void refetch({ cancelRefetch: false });
  }, [revision, loaded, isFetching, isError, refetch, slug]);
  return photos;
}
