import { useTranslation } from 'react-i18next';
import type { SharedSelection } from '../../shared/schemas/selection';

export function SelectionStatus({ board }: { board: SharedSelection }) {
  const { t, i18n } = useTranslation();
  const date = (value: string) => new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium', timeStyle: 'long',
  }).format(new Date(value));
  return <div className="selection-board__status" role="status">
    <strong className="selection-board__count">
      {t('selection.progress', { count: board.photos.length, quota: board.quota })}
    </strong>
    <span>{board.submittedAt ? t('selection.submitted', {
      version: board.version, date: date(board.submittedAt),
    }) : t('selection.open')}</span>
    {board.reopenedAt ? <span>{t('selection.reopened', { date: date(board.reopenedAt) })}</span> : null}
  </div>;
}
