// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminAccessProvider } from '../../../src/app/admin/AdminAccessContext';
import { GalleryFaceIndexPanel } from '../../../src/app/admin/GalleryFaceIndexPanel';
import { indexGalleryFaces } from '../../../src/app/admin/faceIndexApi';
import { adminResourceFragment } from '../../../src/app/admin/resources';
import { i18n } from '../../../src/app/i18n';
import { useFaceSearchAccess } from '../../../src/app/public/useFaceSearchAccess';
import type { AdminEvent, PublicEvent } from '../../../src/shared/schemas/gallery';
import type { AdminFaceIndex } from '../../../src/shared/schemas/face';

const engine = vi.hoisted(() => ({ detect: vi.fn(), embed: vi.fn(), release: vi.fn() }));
const load = vi.hoisted(() => vi.fn());
vi.mock('../../../src/browser/faces', () => ({ FaceInference: { load } }));

const gallery: AdminEvent = {
  id: 'event-1', slug: 'test', title: 'Test', description: null, localizedCopy: null, service: null,
  startsAt: '2029-01-01T12:00:00Z', timezone: 'UTC', retentionDays: null, coverPhotoId: null, access: 'protected',
  visibility: 'published', allowDownloads: false, keepOriginals: false, showOnGalleryPage: false,
  showPhotoMetadata: false, retouchSelectionEnabled: false, faceSearchEnabled: true, faceSearchAvailable: true,
  nearbySearchEnabled: false, offlineAt: null, deletingAt: null, revision: 1, storageBytes: 123,
  createdAt: '2029-01-01T12:00:00Z', updatedAt: '2029-01-01T12:00:00Z', photoCount: 1,
};
const initial: AdminFaceIndex = {
  state: 'pending', source: 'import', generation: 1, total: 1, scanned: 0, publishedFaces: 0, storedFaces: 0,
  expiresAt: null, purge: 'idle', candidates: [{ id: 'photo-1', revision: 2 }],
};
const expiresAt = '2030-01-01T12:00:00.000Z';
const close = vi.fn();

beforeAll(async () => {
  i18n.addResourceBundle('en', 'translation', adminResourceFragment.en, true, true);
  await i18n.changeLanguage('en');
});

beforeEach(() => {
  load.mockResolvedValue(engine);
  engine.detect.mockResolvedValue([{}]);
  engine.embed.mockImplementation(() => Promise.resolve(Array.from({ length: 128 }, () => 0.125)));
  engine.release.mockResolvedValue(undefined);
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close }));
});

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

function backend() {
  let status: AdminFaceIndex = { ...initial };
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/face-index')) return Promise.resolve(Response.json(status));
    if (url.endsWith('/face-index/photos/photo-1')) return Promise.resolve(new Response('synthetic-prepared-copy'));
    if (url.endsWith('/purge-faces')) {
      status = { ...status, state: 'disabled', purge: 'pending' };
      return Promise.resolve(Response.json({ queued: true }, { status: 202 }));
    }
    if (url.endsWith('/photos/photo-1/faces') && typeof init?.body === 'string') {
      const body = JSON.parse(init.body) as { expiresAt: string; faces: unknown[] };
      status = { ...status, scanned: 1, state: body.faces.length ? 'ready' : 'empty', candidates: [],
        expiresAt: body.expiresAt, storedFaces: body.faces.length, publishedFaces: body.faces.length };
      return Promise.resolve(Response.json({ photoId: 'photo-1', indexed: body.faces.length }));
    }
    return Promise.reject(new Error('unexpected request'));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function mount(readOnly = false) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AdminAccessProvider readOnly={readOnly}><GalleryFaceIndexPanel event={gallery} /></AdminAccessProvider>
  </QueryClientProvider>);
}

describe('manual portrait indexing', () => {
  it('refreshes a recently completed index on return from import and scans only the addition with the existing expiry', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
    const expiry = new Date(Date.now() + 86_400_000).toISOString();
    const ready: AdminFaceIndex = { ...initial, state: 'ready', scanned: 1, publishedFaces: 1,
      storedFaces: 1, candidates: [], expiresAt: expiry };
    client.setQueryData(['admin-face-index', gallery.id, true], ready);
    const pending: AdminFaceIndex = { ...ready, state: 'pending', total: 2, candidates: [{ id: 'photo-2', revision: 0 }] };
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json(pending))
      .mockResolvedValueOnce(new Response('second prepared photo'))
      .mockResolvedValueOnce(Response.json({ photoId: 'photo-2', indexed: 1 }))
      .mockImplementation(() => Promise.resolve(Response.json({ ...ready, scanned: 2, total: 2, storedFaces: 2 })));
    vi.stubGlobal('fetch', fetchMock);
    render(<QueryClientProvider client={client}>
      <AdminAccessProvider readOnly={false}><GalleryFaceIndexPanel event={{ ...gallery, photoCount: 2 }} /></AdminAccessProvider>
    </QueryClientProvider>);
    expect(await screen.findByText(/1 of 2 photos scanned/)).toBeVisible();
    expect(screen.queryByLabelText('Index duration in days')).toBeNull();
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(/I have informed/));
    fireEvent.click(screen.getByText('Continue indexing'));
    expect(await screen.findByText(/2 of 2 photos scanned/)).toBeVisible();
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/v1/admin/galleries/event-1/face-index/photos/photo-2');
    const writes = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(writes).toHaveLength(1);
    expect(writes[0]?.[0]).toBe('/api/v1/admin/photos/photo-2/faces');
    expect(JSON.parse(writes[0]?.[1]?.body as string)).toMatchObject({ expiresAt: expiry, revision: 0 });
  });

  it('offers indexing immediately after the owner saves the opt-in', async () => {
    const calls = backend();
    calls.mockResolvedValueOnce(Response.json({ ...initial, state: 'disabled', candidates: [] }));
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    const view = (enabled: boolean) => <QueryClientProvider client={client}>
      <AdminAccessProvider readOnly={false}>
        <GalleryFaceIndexPanel event={{ ...gallery, faceSearchEnabled: enabled }} />
      </AdminAccessProvider>
    </QueryClientProvider>;
    const { rerender } = render(view(false));
    await waitFor(() => expect(calls).toHaveBeenCalledOnce());
    expect(screen.queryByText('Index portraits')).toBeNull();
    rerender(view(true));
    expect(await screen.findByText('Index portraits')).toBeDisabled();
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it('requires separate permission, sends only the pattern with its expiry, and confirms a purge', async () => {
    const fetchMock = backend();
    mount();
    const start = await screen.findByText('Index portraits', {}, { timeout: 5000 });
    expect(start).toBeDisabled();
    expect(load).not.toHaveBeenCalled();
    expect(screen.getByText(/128 numbers/)).toBeVisible();
    fireEvent.click(screen.getByLabelText(/I have informed/));
    fireEvent.click(start);
    expect(await screen.findByText(/Index ready for published/, {}, { timeout: 5000 })).toBeVisible();
    expect(engine.release).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    const sent = fetchMock.mock.calls.find(([url]) => url.endsWith('/photos/photo-1/faces'))?.[1];
    expect(sent?.method).toBe('POST');
    expect(sent?.body).not.toContain('synthetic-prepared-copy');
    const body = JSON.parse(sent?.body as string) as { expiresAt: string; faces: { embedding: number[] }[] };
    expect(body).toMatchObject({ generation: 1, modelId: 'sface-2021dec', revision: 2, faces: [{ faceNumber: 0 }] });
    expect(body.faces[0]?.embedding).toHaveLength(128);
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());
    fireEvent.click(screen.getByText('Purge portrait index'));
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/purge-faces'))).toBe(false);
    fireEvent.click(screen.getAllByText('Purge portrait index').at(-1)!);
    expect(await screen.findByText('Search disabled. Purge queued.')).toBeVisible();
  });

  it('keeps an empty detection resumable without transmitting any image content', async () => {
    engine.detect.mockResolvedValue([]);
    const fetchMock = backend();
    const progress = vi.fn();
    await indexGalleryFaces(gallery.id, initial, expiresAt, new AbortController().signal, progress);
    expect(engine.embed).not.toHaveBeenCalled();
    expect(progress).toHaveBeenCalledWith({ scanned: 1, total: 1 });
    const body = fetchMock.mock.calls.find(([url]) => url.endsWith('/faces'))?.[1]?.body;
    expect(JSON.parse(body as string)).toMatchObject({ faces: [], expiresAt });
    expect(close).toHaveBeenCalledOnce();
  });

  it('cancels in-flight local work, closes the image and releases both models before any write', async () => {
    const fetchMock = backend();
    const controller = new AbortController();
    engine.detect.mockImplementationOnce(() => { controller.abort(); return Promise.resolve([{}]); });
    await expect(indexGalleryFaces(gallery.id, initial, expiresAt, controller.signal, vi.fn())).rejects.toMatchObject({ name: 'AbortError' });
    expect(close).toHaveBeenCalledOnce();
    expect(engine.release).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('shows a separate explanation for the demo without requesting owner-only data', async () => {
    const fetchMock = backend();
    mount(true);
    expect(screen.getByText(/fictional portraits prepared separately/)).toBeVisible();
    expect(screen.queryByText('Index portraits')).toBeNull();
    await waitFor(() => expect(fetchMock).not.toHaveBeenCalled());
  });

  it('withdraws the search affordance when the index expires on an open gallery', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(expiresAt) - 1);
    const detail: PublicEvent = { ...gallery, coverPhotoUrl: null, faceSearchExpiresAt: expiresAt };
    const view = renderHook(() => useFaceSearchAccess(detail));
    expect(view.result.current).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(view.result.current).toBe(false);
  });
});
