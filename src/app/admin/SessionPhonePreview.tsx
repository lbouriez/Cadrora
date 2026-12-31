import { useTranslation } from 'react-i18next';

import type { ServiceCard } from '../../shared/schemas';
import { SessionStoryContent } from '../public/SessionStoryContent';

/** Render the public slide with the phone framing even on a desktop monitor. */
export function SessionPhonePreview({ card }: { card: ServiceCard }) {
  const { t } = useTranslation();
  return <figure>
    <figcaption>{t('admin.serviceEditor.mobilePreview')}</figcaption>
    <div className="session-story session-story--preview"><div className="session-story__panel">
      <SessionStoryContent card={card} immediate preview />
    </div></div>
  </figure>;
}
