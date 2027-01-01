import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../components';
import { currentChoices, lightroomManifest, SnapshotUnavailable } from './lightroom';
import { saveFile } from './export';
import './resources';

type Source = { version: number; photos: { filename: string }[] }
  | { view: 'favorites' | 'retouch'; eventId: string; total: number };

export function LightroomExport({ slug, source }: { slug: string; source: Source }) {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<'busy' | 'error' | 'unavailable' | 'idle'>('idle');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const busy = state === 'busy';

  async function save(plugin: boolean) {
    if (abort.current) return;
    const controller = new AbortController();
    abort.current = controller;
    setState('busy');
    try {
      if (plugin) {
        const { lightroomPlugin } = await import('./lightroomPlugin');
        const zip = await lightroomPlugin();
        controller.signal.throwIfAborted();
        saveFile(zip, 'Cadrora-Lightroom-Classic.zip');
      } else {
        const photos = 'photos' in source ? source.photos :
          await currentChoices(source.eventId, slug, source.view, source.total, controller.signal);
        const kind = 'version' in source ? `v${source.version}` as const : source.view;
        const data = lightroomManifest(slug, kind, photos, i18n.language);
        controller.signal.throwIfAborted();
        saveFile(new Blob([data], { type: 'application/octet-stream' }), slug + '-' + kind + '.cadrora');
      }
      setState('idle');
    } catch (error) {
      if (!controller.signal.aborted) setState(error instanceof SnapshotUnavailable ? 'unavailable' : 'error');
    } finally {
      abort.current = null;
    }
  }

  return <details className="selection-board__details lightroom-export">
    <summary>{'version' in source
      ? t('selection.lrVersion', { version: source.version })
      : t(source.view === 'favorites' ? 'selection.lrHearts' : 'selection.lrCurrent', { count: source.total })}</summary>
    <p>{t('selection.lrHow')}</p>
    {'view' in source ? <p>{t('selection.lrLive')}</p> : null}
    <div className="selection-board__actions">
      <Button disabled={busy} onClick={() => void save(false)}>{t('selection.lrFile')}</Button>
      <Button disabled={busy} variant="secondary" onClick={() => void save(true)}>{t('selection.lrPlugin')}</Button>
    </div>
    <p>{t('selection.lrInstall')}</p>
    {busy ? <p role="status">{t('selection.lrBusy')}</p> : null}
    {state === 'unavailable' ? <p role="alert">{t('selection.lrUnavailable')}</p> : null}
    {state === 'error' ? <p role="alert">{t('selection.lrError')}</p> : null}
  </details>;
}
