import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ImportJournalJob, IndexedDbImportJournal } from '../../browser/jobs';
import { Button, ConfirmDialog } from '../components';

interface LocalImportCleanupProps {
  journal: IndexedDbImportJournal;
  job: ImportJournalJob;
  onRefresh: () => Promise<void>;
}

export function LocalImportCleanup({ journal, job, onRefresh }: LocalImportCleanupProps) {
  const { t, i18n } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [usage, setUsage] = useState<{ count: number; bytes: number }>();
  useEffect(() => {
    let current = true;
    void journal.usage(job.id).then((data) => { if (current) setUsage(data); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [job, journal]);
  const forget = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!await journal.forget(job)) setFailed(true);
      await onRefresh();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  return <div className="admin-import__local">
    {usage ? <p>{t('adminImport.localUsage', {
      count: usage.count,
      size: new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 }).format(Math.ceil(usage.bytes / 10_000) / 100),
      date: new Date(job.updatedAt).toLocaleString(i18n.language),
    })}</p> : null}
    <Button variant="secondary" onClick={() => setConfirm(true)}>{t('adminImport.forget')}</Button>
    {failed ? <p role="alert">{t('adminImport.forgetError')}</p> : null}
    <ConfirmDialog open={confirm} title={t('adminImport.forget')} isConfirming={busy}
      cancelLabel={t('adminImport.keepLocal')} closeLabel={t('adminImport.keepLocal')}
      confirmLabel={t('adminImport.confirmForget')} onCancel={() => { if (!busy) setConfirm(false); }}
      onConfirm={() => void forget()}>
      <p>{t('adminImport.forgetDescription')}</p>
    </ConfirmDialog>
  </div>;
}
