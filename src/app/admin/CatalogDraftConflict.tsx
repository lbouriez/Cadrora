import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from '../../shared/zod';
import { Button } from '../components';

/** Resolve overlapping fields only. Neither choice submits the form. */
export function CatalogDraftConflict({ labels, busy, resolve }: {
  labels: string[]; busy: boolean; resolve: (keepLocal: boolean) => void;
}) {
  const { t } = useTranslation();
  const notice = useRef<HTMLParagraphElement>(null);
  const visible = labels.length > 0;
  useEffect(() => {
    if (visible) notice.current?.focus();
  }, [visible]);
  if (!visible) return null;
  return <div className="admin-event-form__conflict">
    <p ref={notice} role="alert" tabIndex={-1}>{t('admin.events.conflict')} {labels.join(' · ')}</p>
    <div className="admin-event-form__choices">
      <Button type="button" disabled={busy} onClick={() => resolve(false)}>{t('admin.events.acceptRemote')}</Button>
      <Button type="button" disabled={busy} variant="secondary" onClick={() => resolve(true)}>{t('admin.events.keepDraft')}</Button>
    </div>
  </div>;
}

/** A server rollback can return a valid older snapshot without an edit revision. Never guess it. */
export function CatalogReadError({ error, message, retry }: { error: unknown; message: string; retry: () => void }) {
  const { t } = useTranslation();
  const outdated = error instanceof z.ZodError && error.issues.some(issue => issue.path.at(-1) === 'revision');
  return <div>
    <p role="alert">{outdated ? t('admin.catalog.revisionUnavailable') : message}</p>
    <Button type="button" variant="secondary" onClick={retry}>{t('admin.session.retry')}</Button>
  </div>;
}
