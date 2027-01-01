import { GalleryStatisticsSchema, type GalleryStatistics } from '../../shared/schemas/galleryStatistics';
import { apiFetch } from '../apiFetch';

export async function getGalleryStatistics(eventId: string, signal: AbortSignal) {
  const response = await apiFetch('/api/v1/admin/galleries/' + encodeURIComponent(eventId) + '/statistics',
    { cache: 'no-store', signal, credentials: 'same-origin' });
  if (!response.ok) throw new Error('Gallery statistics unavailable');
  const stats = GalleryStatisticsSchema.parse(await response.json());
  if (stats.id !== eventId) throw new Error('Unexpected gallery');
  return stats;
}

export function activityPeriod(stats: GalleryStatistics, length: number) {
  const data = new Map(stats.days.map(row => [row.day, row]));
  const end = Date.parse(stats.asOf);
  const totals = { opens: 0, downloads: 0, originals: 0, bytes: 0 };
  let latest = '';
  const rows = Array.from({ length }, (_, i) => {
    const day = new Date(end - (length - i - 1) * 86_400_000).toISOString().slice(0, 10);
    const row = data.get(day);
    if (!row) return { day, opens: 0, downloads: 0, originals: 0, bytes: 0 };
    totals.opens += row.opens;
    totals.downloads += row.downloads;
    totals.originals += row.originals;
    totals.bytes += row.bytes;
    if (row.opens || row.downloads) latest = day;
    return row;
  });
  return { rows, totals, latest };
}
