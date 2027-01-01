import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import type { GalleryStatistics } from '../../shared/schemas/galleryStatistics';
import { BackLink, Button, ProgressBar, Spinner } from '../components';
import { saveFile } from '../selection/export';
import { useAdminAccess } from './AdminAccessContext';
import { formatMediaStorage } from './formatMediaStorage';
import { activityPeriod, getGalleryStatistics } from './galleryActivity';
import './statistics.css';

function Snapshot({ stats }: { stats: GalleryStatistics }) {
  const { t, i18n } = useTranslation();
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const selection = stats.selection;
  const gallery = '/admin/galleries/' + encodeURIComponent(stats.id);
  return <section className="admin-card gallery-stats__snapshot">
    <div>
      <h2 className="admin-card__title">{t('admin.stats.current')}</h2>
      <p>{t('admin.stats.snapshot', { date: date.format(new Date(stats.asOf)) })}</p>
    </div>
    <dl>
      <div><dt>{t('admin.stats.published')}</dt><dd>{stats.published}</dd></div>
      {selection && <>
        <div><dt>{t('admin.stats.favorites')}</dt><dd>{selection.favorites}</dd></div>
        <div><dt>{t('admin.stats.retouch')}</dt><dd>{selection.quota ?
          t('admin.stats.choices', { count: selection.retouch, quota: selection.quota }) : selection.retouch}</dd></div>
      </>}
    </dl>
    {selection ? <>
      {selection.quota ? <ProgressBar label={t('admin.stats.retouch')} value={selection.retouch} max={selection.quota} /> : null}
      <p>{selection.submittedAt
        ? t('admin.stats.submitted', { date: date.format(new Date(selection.submittedAt)), version: selection.version })
        : t(!selection.enabled ? 'admin.stats.closed' : selection.quota ? 'admin.stats.inProgress' : 'admin.stats.free')}</p>
      <Link className="button button--primary" to={gallery + '/selections'}>{t('admin.stats.review')}</Link>
    </> : <p>{t('admin.stats.public')}</p>}
    <Link className="button button--secondary" to={gallery}>{t('admin.stats.settings')}</Link>
  </section>;
}

function Activity({ stats }: { stats: GalleryStatistics }) {
  const { t, i18n } = useTranslation();
  const [length, setLength] = useState(30);
  const [metric, setMetric] = useState<'opens' | 'downloads'>('opens');
  const [exportFailed, setExportFailed] = useState(false);
  const { totals, rows, latest } = activityPeriod(stats, length);
  const peak = Math.max(0, ...rows.map(row => row[metric]));
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' });
  const short = new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const number = new Intl.NumberFormat(i18n.language);
  const storage = formatMediaStorage(totals.bytes, i18n.language);
  const labels = ['day', 'opens', 'downloads', 'originals', 'byteUnit'].map(key => t('admin.stats.' + key));
  const exportDays = () => {
    const content = [labels.join(','), ...rows.map(row =>
      [row.day, row.opens, row.downloads, row.originals, row.bytes].join(','))].join('\r\n');
    try {
      saveFile(new Blob(['\uFEFF', content, '\r\n'], { type: 'text/csv;charset=utf-8' }),
        stats.slug + '-' + rows[length - 1]!.day + '-' + length + 'd.csv');
      setExportFailed(false);
    } catch {
      setExportFailed(true);
    }
  };

  return <section className="admin-card gallery-stats__activity">
    <div className="gallery-stats__line">
      <h2 className="admin-card__title">{t('admin.stats.daily')}</h2>
      <div role="group" className="gallery-stats__range" aria-label={t('admin.stats.period')}>
        {[7, 30, 90].map(days => <Button key={days} aria-pressed={days === length} onClick={() => setLength(days)}
          variant={days === length ? 'primary' : 'secondary'}>{t('admin.stats.days', { count: days })}</Button>)}
      </div>
    </div>
    <p aria-live="polite">{t('admin.stats.dates', {
      first: date.format(new Date(rows[0]!.day)), last: date.format(new Date(rows[length - 1]!.day)),
    })}</p>
    <div className="gallery-stats__totals">
      {(['opens', 'downloads'] as const).map(key => <Button key={key} variant="secondary"
        aria-pressed={metric === key} onClick={() => setMetric(key)}>
        <span>{t('admin.stats.' + key)}</span><strong>{number.format(totals[key])}</strong>
      </Button>)}
      <div><span>{t('admin.stats.originals')}</span><strong>{number.format(totals.originals)}</strong></div>
      <div><span>{t('admin.stats.bytes')}</span><strong>{storage.amount} {t('admin.settings.storageUnits.' + storage.unit)}</strong></div>
    </div>
    {latest ? <>
      <div className="gallery-stats__line"><strong>{t('admin.stats.' + metric)}</strong><span>{t('admin.stats.peak', { value: number.format(peak) })}</span></div>
      <div className="gallery-stats__plot" aria-hidden="true">
        {rows.map(row => <div key={row.day} title={date.format(new Date(row.day)) + ' · ' + number.format(row[metric])}>
          <span style={{ height: row[metric] ? 'max(3px, ' + (100 * row[metric] / peak) + '%)' : '0' }} />
        </div>)}
      </div>
      <div className="gallery-stats__line" aria-hidden="true">
        {[0, Math.floor(length / 2), length - 1].map(index => <span key={index}>{short.format(new Date(rows[index]!.day))}</span>)}
      </div>
      <p>{t('admin.stats.latest', { day: date.format(new Date(latest)) })}</p>
    </> : <p className="gallery-stats__empty">{t('admin.stats.empty')}</p>}
    <details>
      <summary>{t('admin.stats.details')}</summary>
      <Button variant="secondary" onClick={exportDays}>{t('admin.stats.csv')}</Button>
      {exportFailed && <p role="alert">{t('admin.stats.exportError')}</p>}
      <div className="gallery-stats__table" role="region" aria-label={t('admin.stats.table')} tabIndex={0}>
        <table>
          <caption>{t('admin.stats.table')}</caption>
          <thead><tr>{labels.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{rows.slice().reverse().map(row => <tr key={row.day}>
            <th scope="row">{row.day}</th><td>{row.opens}</td><td>{row.downloads}</td>
            <td>{row.originals}</td><td>{number.format(row.bytes)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
    <p>{t('admin.stats.scope')}</p>
    <p>{t('admin.stats.privacy')}</p>
  </section>;
}

export function GalleryStatisticsPage({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const { readOnly } = useAdminAccess();
  const query = useQuery({
    queryKey: ['admin-statistics', eventId], queryFn: ({ signal }) => getGalleryStatistics(eventId, signal),
    enabled: !readOnly, retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  return <div className="gallery-stats">
    <header className="admin-workspace__heading">
      <BackLink to="/admin/galleries">{t('admin.events.back')}</BackLink>
      <p className="admin-demo-intro__eyebrow">{t('admin.stats.preface')}</p>
      <div className="gallery-stats__line">
        <h1>{readOnly || query.isError ? t('admin.stats.title') : query.data?.title ?? t('admin.stats.title')}</h1>
        {!readOnly && <Button variant="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {t(query.isError ? 'admin.stats.retry' : 'admin.stats.refresh')}
        </Button>}
      </div>
    </header>
    {readOnly ? <p role="alert">{t('admin.stats.denied')}</p> : query.isError ? <p role="alert">{t('admin.stats.error')}</p>
      : query.isPending ? <Spinner label={t('admin.stats.loading')} /> : <>
        <Activity stats={query.data} />
        <Snapshot stats={query.data} />
      </>}
  </div>;
}
