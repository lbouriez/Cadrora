import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import { galleryListingDefault } from '../../shared/galleryLifecycle';
import type { Event } from '../../shared/schemas';
import { Button, InfoTooltip, Input, Select, Textarea } from '../components';
import { getPublicSiteSettings } from '../public/api';
import { useAdminAccess } from './AdminAccessContext';
import { GalleryAccessWindow } from './GalleryAccessWindow';
import type { GalleryFields } from './galleryEditorFields';
import { GalleryServiceField } from './GalleryServiceField';
import { useGalleryEditor } from './useGalleryEditor';

interface OptionsProps {
  fields: GalleryFields;
  change: (patch: Partial<GalleryFields>) => void;
  directory: boolean;
  faceSearchAvailable: boolean;
}

function GalleryOptions({ fields, change, directory, faceSearchAvailable }: OptionsProps) {
  const { t } = useTranslation();
  return <fieldset className="admin-event-form__options">
    <legend>{t('admin.events.options')}</legend>
    {directory ? <div className="admin-event-form__option-with-info">
      <label><input checked={fields.showOnGalleryPage} name="showOnGalleryPage" type="checkbox"
        onChange={(e) => change({ showOnGalleryPage: e.target.checked })} /> {t('admin.events.showOnGalleryPage')}</label>
      <InfoTooltip text={t('admin.events.showOnGalleryPageHint')} />
    </div> : null}
    <label><input checked={fields.allowDownloads} name="allowDownloads" type="checkbox"
      onChange={(e) => change({ allowDownloads: e.target.checked, keepOriginals: false })} /> {t('admin.events.allowDownloads')}</label>
    {fields.allowDownloads ? <>
      <div className="admin-event-form__option-with-info admin-event-form__option-with-info--dependent">
        <label><input checked={fields.keepOriginals} name="keepOriginals" type="checkbox"
          onChange={(e) => change({ keepOriginals: e.target.checked })} /> {t('admin.events.keepOriginals')}</label>
        <InfoTooltip text={t('admin.events.keepOriginalsHint')} />
      </div>
      <p className="field__hint">{t('admin.events.originalPrivacy')}</p>
    </> : null}
    <p className="field__hint" id="face-option-privacy">{t(faceSearchAvailable ? 'admin.faceIndex.notice' : 'admin.faceIndex.unavailable')}</p>
    <label><input aria-describedby="face-option-privacy" checked={fields.faceSearchEnabled} name="faceSearchEnabled" type="checkbox"
      disabled={!faceSearchAvailable && !fields.faceSearchEnabled}
      onChange={(e) => change({ faceSearchEnabled: e.target.checked, nearbySearchEnabled: false })} /> {t('admin.events.faceSearch')}</label>
    <div className="admin-event-form__option-with-info admin-event-form__option-with-info--dependent">
      <label><input checked={fields.nearbySearchEnabled} disabled={!faceSearchAvailable || !fields.faceSearchEnabled} name="nearbySearchEnabled"
        onChange={(e) => change({ nearbySearchEnabled: e.target.checked })} type="checkbox" /> {t('admin.events.nearbySearch')}</label>
      <InfoTooltip text={t('admin.events.nearbySearchHint')} />
    </div>
    <label><input checked={fields.showPhotoMetadata} name="showPhotoMetadata" type="checkbox"
      onChange={(e) => change({ showPhotoMetadata: e.target.checked })} /> {t('admin.events.showPhotoMetadata')}</label>
    {fields.access === 'protected' ? <div className="admin-event-form__option-with-info">
      <label><input checked={fields.retouchSelectionEnabled} name="retouchSelectionEnabled" type="checkbox"
        onChange={(e) => change({ retouchSelectionEnabled: e.target.checked })} /> {t('admin.events.retouchSelectionEnabled')}</label>
      <InfoTooltip text={t('admin.events.retouchSelectionEnabledHint')} />
    </div> : null}
  </fieldset>;
}

/** One owner editor for new and existing galleries. The password never enters the draft cache. */
export function GalleryEditor({ event, faceSearchAvailable }: { event?: Event; faceSearchAvailable?: boolean | undefined }) {
  const { t } = useTranslation();
  const { readOnly } = useAdminAccess();
  const site = useQuery({ queryFn: getPublicSiteSettings, queryKey: ['public-site-settings'] });
  const directory = site.data?.galleryDirectoryEnabled === true;
  const { fields, change, password, setPassword, save, unsaved, conflict, conflicts, resolve } = useGalleryEditor(event, directory, readOnly);
  const created = event ? undefined : save.data;
  const confirmation = useRef<HTMLElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const startAnother = useRef(false);
  useLayoutEffect(() => {
    if (created) {
      confirmation.current?.focus({ preventScroll: true });
      confirmation.current?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
    } else if (startAnother.current) {
      startAnother.current = false;
      title.current?.focus();
    }
  }, [created]);
  if (created) return <section aria-labelledby="draft-created-title" className="admin-card admin-draft-created"
    ref={confirmation} tabIndex={-1}>
    <h2 className="admin-card__title" id="draft-created-title">{t('admin.events.created', { title: created.title })}</h2>
    <Link className="button button--primary" to={`/admin/galleries/${encodeURIComponent(created.id)}/import`}>{t('admin.events.import')}</Link>
    <Link className="button button--secondary" to={`/admin/galleries/${encodeURIComponent(created.id)}`}>{t('admin.events.settings')}</Link>
    <Button variant="secondary" onClick={() => { startAnother.current = true; save.reset(); }}>{t('admin.events.createAnother')}</Button>
  </section>;
  const heading = event ? 'event-settings-title' : 'event-create-title';
  return <section aria-labelledby={heading} className={event ? 'admin-card admin-event-settings' : 'admin-card'}>
    <h2 className="admin-card__title" id={heading}>{t(event ? 'admin.events.settingsSectionTitle' : 'admin.events.createTitle')}</h2>
    {!event ? <p className="admin-card__description">{t('admin.events.createDescription')}</p> : null}
    <form className="admin-event-form" onSubmit={(submit) => {
      submit.preventDefault();
      if (!readOnly && !save.isPending && !conflict) save.mutate();
    }}>
      {conflict ? <div className="admin-event-form__conflict">
        <p role="alert">{t('admin.events.conflict')} {conflicts.map(key => t(`admin.events.${key}`)).join(' · ')}</p>
        {password ? <p>{t('admin.events.conflictPassword')}</p> : null}
        <div className="admin-event-form__choices">
          <Button type="button" disabled={save.isPending} onClick={() => resolve(false)}>{t('admin.events.acceptRemote')}</Button>
          {conflicts.length > 0 ? <Button type="button" disabled={save.isPending} variant="secondary"
            onClick={() => resolve(true)}>{t('admin.events.keepDraft')}</Button> : null}
        </div>
      </div> : null}
      <fieldset className="admin-event-form__fields" disabled={save.isPending || conflict}>
        <Input inputRef={title} label={t('admin.events.title')} maxLength={160} name="title" required value={fields.title}
          onChange={(e) => change({ title: e.target.value })} />
        <GalleryAccessWindow event={event} value={fields.window} onChange={(window) => change({ window })} />
        <Textarea className="admin-event-form__textarea" label={t('admin.events.description')} maxLength={5000}
          name="description" value={fields.description} onChange={(e) => change({ description: e.target.value })} />
        <GalleryServiceField value={fields.service} onChange={(service) => change({ service })} />
        <Select label={t('admin.events.access')} onChange={(e) => {
          const access = e.target.value === 'public' ? 'public' : 'protected';
          setPassword('');
          change({ access, showOnGalleryPage: galleryListingDefault(access) });
        }} value={fields.access}>
          <option value="protected">{t('admin.events.protected')}</option>
          {directory || fields.access === 'public' ? <option disabled={!directory} value="public">{t('admin.events.public')}</option> : null}
        </Select>
        {fields.access === 'protected' ? <>
          <p className="field__hint">{t('admin.events.protectedListingHint')}</p>
          <Input autoComplete="new-password" label={t(event?.access === 'protected' ? 'admin.events.newPassword' : 'admin.events.password')}
            minLength={8} maxLength={200} name="password" onChange={(e) => setPassword(e.target.value)}
            required={event?.access !== 'protected'} type="password" value={password} />
        </> : null}
        <GalleryOptions change={change} directory={directory} fields={fields} faceSearchAvailable={readOnly || faceSearchAvailable === true} />
      </fieldset>
      {save.isError && !conflict ? <p role="alert">{t(event ? 'admin.events.updateError' : 'admin.events.createError')}</p> : null}
      {unsaved ? <p role="status">{t('admin.events.unsaved')}</p>
        : event && save.isSuccess ? <p role="status">{t('admin.events.updated')}</p> : null}
      {readOnly ? <p className="admin-card__description">{t('admin.demo.formPlayground')}</p> : null}
      <Button disabled={readOnly || save.isPending || conflict} type="submit">{t(event ? 'admin.events.save' : 'admin.events.create')}</Button>
    </form>
  </section>;
}
