// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import { i18n } from '../../../src/app/i18n';
import { AdminAccessProvider } from '../../../src/app/admin/AdminAccessContext';
import { activityPeriod } from '../../../src/app/admin/galleryActivity';
import { GalleryStatisticsPage } from '../../../src/app/admin/GalleryStatisticsPage';
import { statisticsResources } from '../../../src/app/admin/statisticsResources';

const stats = { asOf: '2026-03-01T00:00:01Z', slug: 'lac', title: 'Lac', id: 'lake', selection: null, published: 500,
  days: [
    { day: '2026-02-22', opens: 21, downloads: 0, originals: 0, bytes: 0 },
    { day: '2026-02-23', opens: 1, downloads: 0, originals: 0, bytes: 0 },
    { day: '2026-03-01', opens: 2, downloads: 1, originals: 1, bytes: 123 },
  ] };

beforeAll(async () => {
  i18n.addResourceBundle('fr', 'translation', statisticsResources.fr, true, true);
  await i18n.changeLanguage('fr');
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount(readOnly = false) {
  render(<MemoryRouter><QueryClientProvider client={new QueryClient()}>
    <AdminAccessProvider readOnly={readOnly}><GalleryStatisticsPage eventId="lake" /></AdminAccessProvider>
  </QueryClientProvider></MemoryRouter>);
}

it('uses consecutive UTC dates, fills gaps, and never counts an earlier period', () => {
  const weekly = activityPeriod(stats, 7);
  expect(weekly.totals).toEqual({ opens: 3, downloads: 1, originals: 1, bytes: 123 });
  expect(weekly.rows[0]?.day).toBe('2026-02-23');
  expect(weekly.rows[5]).toMatchObject({ day: '2026-02-28', opens: 0 });
  expect(weekly.latest).toBe('2026-03-01');
  expect(activityPeriod({ ...stats, days: [] }, 90).latest).toBe('');
});

it('shows current totals, changes the period and metric without extra requests', async () => {
  const fetcher = vi.fn(() => Promise.resolve(Response.json(stats)));
  vi.stubGlobal('fetch', fetcher);
  mount();
  await screen.findByText('Lac');
  expect(screen.getByText('24')).toBeVisible();
  fireEvent.click(screen.getByText('7 jours'));
  expect(screen.getByText('3')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Téléchargements/u }));
  expect(screen.getByRole('button', { name: /Téléchargements/u })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByText('90 jours'));
  expect(document.querySelectorAll('.gallery-stats tbody tr')).toHaveLength(90);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('never fetches activity for a read-only admin', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  mount(true);
  expect(await screen.findByRole('alert')).toHaveTextContent(/propriétaire/u);
  expect(fetcher).not.toHaveBeenCalled();
});
it('rejects statistics that belong to another gallery and permits a retry', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ ...stats, id: 'different' }))
    .mockResolvedValueOnce(Response.json({ ...stats, days: [] }));
  vi.stubGlobal('fetch', fetcher);
  mount();
  await screen.findByRole('alert');
  fireEvent.click(screen.getByText('Réessayer'));
  expect(await screen.findByText(/Aucune activité/u)).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
