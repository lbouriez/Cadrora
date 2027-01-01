// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import { saveFile } from '../../../src/app/selection/export';
import { i18n } from '../../../src/app/i18n';
import { AdminAccessProvider } from '../../../src/app/admin/AdminAccessContext';
import { activityPeriod } from '../../../src/app/admin/galleryActivity';
import { GalleryStatisticsPage } from '../../../src/app/admin/GalleryStatisticsPage';
import { statisticsResources } from '../../../src/app/admin/statisticsResources';

vi.mock('../../../src/app/selection/export', () => ({ saveFile: vi.fn() }));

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

it('reports a zero peak when only the other metric has activity', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...stats, days: stats.days.slice(0, 2) })));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /Téléchargements/u }));
  expect(screen.getByText(/Maximum par jour.*0$/u)).toBeVisible();
});

it('exports only the selected UTC days and daily counters, and recovers from an export error', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    ...stats, asOf: '2026-02-28T19:00:01-05:00',
    selection: { enabled: true, quota: 10, version: 2, favorites: 8, retouch: 6, submittedAt: null },
  })));
  vi.mocked(saveFile).mockImplementationOnce(() => { throw new Error('Unavailable'); });
  mount();
  fireEvent.click(await screen.findByText('7 jours'));
  fireEvent.click(screen.getByText('Consulter les chiffres par jour'));
  const button = screen.getByRole('button', { name: 'Exporter en CSV' });
  fireEvent.click(button);
  expect(screen.getByRole('alert')).toHaveTextContent(/CSV/u);
  fireEvent.click(button);
  expect(screen.queryByRole('alert')).toBeNull();
  const [blob, filename] = vi.mocked(saveFile).mock.calls.at(-1)!;
  expect(filename).toBe('lac-2026-03-01-7d.csv');
  const content = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Cannot read CSV'));
    reader.readAsText(blob);
  });
  expect(content.split('\r\n')).toEqual([
    'Jour (UTC),Ouvertures,Téléchargements,Dont originaux,Octets',
    '2026-02-23,1,0,0,0',
    ...[24, 25, 26, 27, 28].map(day => '2026-02-' + day + ',0,0,0,0'),
    '2026-03-01,2,1,1,123', '',
  ]);
});

it('hides the previous gallery title and figures when a refresh is denied', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(stats))
    .mockResolvedValueOnce(new Response(null, { status: 403 })));
  mount();
  await screen.findByText('Lac');
  fireEvent.click(screen.getByText('Actualiser'));
  await screen.findByRole('alert');
  expect(screen.queryByText('Lac')).toBeNull();
  expect(screen.queryByText('Exporter en CSV')).toBeNull();
});
