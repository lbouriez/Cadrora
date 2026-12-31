// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useGalleryPhotos } from '../../../src/app/public/useGalleryPhotos';

function renderPhotos() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook((revision: number) => useGalleryPhotos('a-gallery', revision), { initialProps: 2, wrapper });
}
const page = (eventRevision: number) => Response.json({ eventRevision, photos: [], nextCursor: null });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe('gallery photo revision', () => {
  it('revalidates a stale page only once per newer revision', async () => {
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(page(1)));
    vi.stubGlobal('fetch', fetcher);
    const { result, rerender } = renderPhotos();
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
      expect(result.current.isFetching).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
    const [url, options] = fetcher.mock.lastCall ?? [];
    expect(url).toBe('/api/v1/galleries/a-gallery/photos');
    expect(options?.cache).toBe('no-cache');
    expect(options?.headers).toBeInstanceOf(Headers);
    expect(new Headers(options?.headers).get('X-Cadrora-Format')).toBe('2');
    rerender(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockImplementation(() => Promise.resolve(page(3)));
    rerender(3);
    await waitFor(() => expect(result.current.data?.pages[0]?.eventRevision).toBe(3));
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('stops at a new access decision even with older data still in memory', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(page(1)).mockImplementation(() => Promise.resolve(new Response(null, { status: 401 })));
    vi.stubGlobal('fetch', fetcher);
    const { result } = renderPhotos();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isFetching).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
