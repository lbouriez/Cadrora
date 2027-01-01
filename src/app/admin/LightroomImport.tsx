import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../components';
import { saveFile } from '../selection/export';
import { lightroomFolder } from './lightroomFolder';

export function LightroomImport({ gallery, keepOriginals, onFiles }: { gallery: string; keepOriginals: boolean; onFiles: (files: File[]) => void }) {
  const { t } = useTranslation();
  const picker = useRef<HTMLInputElement>(null);
  const [batch, setBatch] = useState<Awaited<ReturnType<typeof lightroomFolder>> | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'folderError' | 'pluginError'>('idle');
  const [open, setOpen] = useState(false);
  const supportsFolders = typeof HTMLInputElement !== 'undefined' && 'webkitdirectory' in HTMLInputElement.prototype;
  const busy = state === 'busy';

  async function download() {
    setState('busy');
    try {
      const { lightroomPlugin } = await import('../selection/lightroomPlugin');
      saveFile(await lightroomPlugin(), 'Cadrora-Lightroom-Classic.zip');
      setState('idle');
    } catch { setState('pluginError'); }
  }

  async function inspect(files: File[]) {
    if (!files.length) return;
    setState('busy');
    setBatch(null);
    try {
      setBatch(await lightroomFolder(files));
      setState('idle');
    } catch { setState('folderError'); }
  }

  return <details className="admin-import__lightroom" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('adminImport.lightroom.title')}</summary>
    <p>{t('adminImport.lightroom.how')}</p>
    {open && supportsFolders ? <input type="file" multiple hidden aria-label={t('adminImport.lightroom.choose')}
      ref={element => {
        picker.current = element;
        if (element) element.webkitdirectory = true;
      }}
      onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        void inspect(files);
      }} /> : null}
    <div className="admin-import__actions">
      <Button disabled={busy} onClick={() => void download()} variant="secondary">{t('adminImport.lightroom.plugin')}</Button>
      {supportsFolders ? <Button disabled={busy} onClick={() => picker.current?.click()} variant="secondary">{t('adminImport.lightroom.choose')}</Button> : null}
    </div>
    {!supportsFolders ? <p>{t('adminImport.lightroom.fallback')}</p> : null}
    {busy ? <p role="status">{t('adminImport.lightroom.busy')}</p> : null}
    {state === 'folderError' || state === 'pluginError' ? <p role="alert">{t('adminImport.lightroom.' + state)}</p> : null}
    {batch ? <>
      <p role="status">{t('adminImport.lightroom.confirm', { count: batch.photos.length, folder: batch.name, gallery })}</p>
      {keepOriginals ? <p>{t('adminImport.lightroom.originals')}</p> : null}
      <div className="admin-import__actions">
        <Button disabled={busy} onClick={() => { setBatch(null); onFiles(batch.photos); }}>{t('adminImport.lightroom.send')}</Button>
        <Button disabled={busy} onClick={() => setBatch(null)} variant="secondary">{t('adminImport.lightroom.cancel')}</Button>
      </div>
    </> : null}
  </details>;
}
