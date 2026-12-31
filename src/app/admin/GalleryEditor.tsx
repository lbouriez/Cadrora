import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { galleryListingDefault } from '../../shared/galleryLifecycle';
import type { Event } from '../../shared/schemas';
import { Button, InfoTooltip, Input, Select, Textarea } from '../components';
import { getPublicSiteSettings } from '../public/api';
import { useAdminAccess } from './AdminAccessContext';
import { createEvent, updateEvent } from './adminEventsApi';
import { GalleryAccessWindow } from './GalleryAccessWindow';
import { galleryEditorFields, galleryPayload } from './galleryEditorFields';
import type { GalleryFields } from './galleryEditorFields';
import { GalleryServiceField } from './GalleryServiceField';
import { useAdminDraft } from './useAdminDraft';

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
  const client = useQueryClient();
  const site = useQuery({ queryFn: getPublicSiteSettings, queryKey: ['public-site-settings'] });
  const directory = site.data?.galleryDirectoryEnabled === true;
  const { value: fields, setValue, markSaved, dirty } = useAdminDraft(
    event ? `gallery:edit:${event.id}` : 'gallery:create', galleryEditorFields(event), !readOnly,
  );
  const change = (patch: Partial<GalleryFields>) => setValue((current) => ({ ...current, ...patch }));
  const [password, setPassword] = useState('');
  const save = useMutation({
    mutationFn: () => {
      const payload = galleryPayload(fields, password, directory, event);
      return event ? updateEvent(event.id, payload) : createEvent(payload);
    },
    onSuccess: async (updated) => {
      setPassword('');
      const saved = galleryEditorFields(event ? updated : undefined);
      setValue(saved);
      markSaved(saved);
      const keys = [['admin-events'], ['admin-event', updated.id], ['publication-summary', updated.id], ['admin-face-index', updated.id],
        ['public-event'], ['public-photos'], ['protected-gallery-preview'], ['public-events'], ['public-gallery-index']];
      await Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
    },
  });
  const heading = event ? 'event-settings-title' : 'event-create-title';
  const unsaved = !readOnly && (dirty || password !== '');
  return <section aria-labelledby={heading} className={event ? 'admin-card admin-event-settings' : 'admin-card'}>
    <h2 className="admin-card__title" id={heading}>{t(event ? 'admin.events.settingsSectionTitle' : 'admin.events.createTitle')}</h2>
    {!event ? <p className="admin-card__description">{t('admin.events.createDescription')}</p> : null}
    <form className="admin-event-form" onSubmit={(submit) => {
      submit.preventDefault();
      if (!readOnly && !save.isPending) save.mutate();
    }}>
      <fieldset className="admin-event-form__fields" disabled={save.isPending}>
        <Input label={t('admin.events.title')} maxLength={160} name="title" required value={fields.title}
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
      {save.isError ? <p role="alert">{t(event ? 'admin.events.updateError' : 'admin.events.createError')}</p> : null}
      {unsaved ? <p role="status">{t('admin.events.unsaved')}</p>
        : event && save.isSuccess ? <p role="status">{t('admin.events.updated')}</p> : null}
      {readOnly ? <p className="admin-card__description">{t('admin.demo.formPlayground')}</p> : null}
      <Button disabled={readOnly || save.isPending} type="submit">{t(event ? 'admin.events.save' : 'admin.events.create')}</Button>
    </form>
  </section>;
}
