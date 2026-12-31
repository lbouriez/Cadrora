// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { GallerySharePreview } from '../../../src/app/admin/GallerySharePreview';
import { galleryDateValue, galleryStart } from '../../../src/app/admin/galleryStart';
import { i18n } from '../../../src/app/i18n';
import { GalleryPage } from '../../../src/app/public/GalleryPage';
import { installPublicResources } from '../../../src/app/public/i18n';
import { PublicEventCards } from '../../../src/app/public/PublicEventCards';
import { galleryDateLabel } from '../../../src/shared/galleryDate';
import { galleryDeadline } from '../../../src/shared/galleryLifecycle';
import type { Event } from '../../../src/shared/schemas';

vi.mock('../../../src/app/public/PublicLayout', () => ({ PublicLayout: ({ children }: { children: ReactNode }) => children }));
vi.mock('../../../src/app/security', () => ({ TurnstileChallenge: () => null }));

const startsAt = '2030-03-09T17:00:00.000Z';
const end = '2030-03-10T17:00:00.000Z';
const timezone = 'America/Toronto';
const day = '2030-03-09';
const item = { id: 'family', slug: 'family', title: 'Family', description: null, service: null, startsAt, createdAt: startsAt };
const gallery: Event = {
  ...item, timezone, coverPhotoId: null, visibility: 'unlisted', access: 'protected', allowDownloads: false,
  faceSearchEnabled: false, nearbySearchEnabled: false, keepOriginals: false, showPhotoMetadata: false,
  retouchSelectionEnabled: false, showOnGalleryPage: false, retentionDays: 1,
  offlineAt: null, deletingAt: null, revision: 0, updatedAt: startsAt,
};

beforeAll(() => { installPublicResources(i18n); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('gallery civil date', () => {
  it.each(['America/Toronto', 'Europe/Paris', 'Asia/Tokyo'])('keeps March 9 when reading in %s', async (reader) => {
    vi.stubEnv('TZ', reader);
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(reader);
    await i18n.changeLanguage('fr');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(end) - 3_600_000);
    const date = galleryDateValue(gallery);
    expect(date).toBe(day);
    expect(galleryStart(date, gallery)).toEqual({ startsAt, timezone });
    expect(galleryDeadline(gallery)).toBe(Date.parse(end));
    for (const retentionDays of [1, null]) {
      const preview = { ...item, sessionDate: date, ...(retentionDays ? { accessEndsAt: end } : {}) };
      vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.endsWith('/preview')
        ? Response.json(preview) : new Response(null, { status: 401 }))));
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      client.setQueryData(['public-site-settings'], { galleryDirectoryEnabled: true });
      const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/e/family']}>
        <GallerySharePreview gallery={{ ...gallery, retentionDays }} />
        <Routes><Route element={<GalleryPage />} path="/e/:slug" /></Routes>
      </MemoryRouter></QueryClientProvider>);
      expect(await screen.findByText(item.title, { selector: 'h1' }, { timeout: 10_000 })).toBeVisible();
      expect(view.container.querySelector('input[type="password"]')).toBeVisible();
      expect(view.container.querySelector('time')).toHaveAttribute('datetime', day);
      expect(view.container.querySelector('time')).toHaveTextContent('9 mars 2030');
      expect(view.container.querySelector('.gallery-heading__date')).toHaveTextContent('9 mars 2030');
      view.unmount();
      client.clear();
    }
  });

  it('uses the gallery day on full and locked cards even when UTC crosses midnight', () => {
    const next = '2030-03-10T04:30:00.000Z';
    const event = { ...gallery, startsAt: next, id: 'public', access: 'public' as const, coverPhotoUrl: null };
    const preview = { ...item, startsAt: next, sessionDate: day };
    expect(galleryDateLabel(event, 'en')).toBe('March 9, 2030');
    expect(galleryDateLabel({ startsAt: next }, 'en')).toBe('March 10, 2030'); // Older server, no zone.
    render(<MemoryRouter><PublicEventCards events={[event]} protectedGalleries={[preview]} language="en" /></MemoryRouter>);
    expect(screen.getAllByText('March 9, 2030')).toHaveLength(2);
  });
});
