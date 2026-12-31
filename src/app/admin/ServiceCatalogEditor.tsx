import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AdminServiceCardSchema, AdminServiceCardsSchema, LanguageSchema, ServiceBookingUrlSchema, ServiceCardUpdateSchema,
  ServiceCopySchema, ServiceCreateSchema, ServicePhotoAlignmentSchema, ServiceResetSchema,
  MAX_SERVICE_DESCRIPTION_LENGTH, MAX_SERVICE_INCLUSIONS, MAX_SERVICE_TARIFFS,
} from '../../shared/schemas';
import { MAX_SITE_SERVICES } from '../../shared/constants';
import type { AdminServiceCard, Language, ServiceCard, ServiceCopy, ServicePhotoAlignment, ServicePhotoFocus } from '../../shared/schemas';
import { Button, Input, Select, Spinner } from '../components';
import { siteProfile } from '../public/siteProfile';
import { ServicePhoto } from '../public/ServicePhoto';
import { SessionPhonePreview } from './SessionPhonePreview';
import { LocalizedTextField } from './LocalizedTextField';
import { uploadMarketingPhoto } from './uploadMarketingPhoto';
import { PhotoCompressionField } from './PhotoCompressionField';
import type { MarketingPhotoCompression } from '../../browser/images/marketingCompression';
import { catalogChanges, catalogJson as apiJson, CatalogRevisionConflict, useCatalogDraft } from './useCatalogDraft';
import { reconcileServiceDraft } from './reconcileServiceDraft';
import { CatalogDraftConflict, CatalogReadError } from './CatalogDraftConflict';

interface ServiceDraft {
  copy: ServiceCopy;
  bookingUrl: string;
  enabled: boolean;
  showOnHome: boolean;
  photoAlignment: ServicePhotoAlignment;
  mobilePhotoAlignment: ServicePhotoAlignment | ServicePhotoFocus | null;
}

function defaultCopy(card: ServiceCard | null, translate: (language: Language, key: string) => string): ServiceCopy {
  const languageCopy = (language: Language) => {
    if (!card?.isBuiltin) return { title: '', shortDescription: '', description: '', points: ['', '', ''], duration: '', priceRange: '', details: '' };
    const prefix = `gallery.servicesPage.${card.id}`;
    const body = translate(language, `${prefix}.body`);
    return {
      title: translate(language, `${prefix}.title`), shortDescription: body, description: body,
      points: [1, 2, 3].map((number) => translate(language, `${prefix}.point${number}`)),
      duration: '', priceRange: '', details: '',
    };
  };
  return { fr: languageCopy('fr'), en: languageCopy('en') };
}

function phoneCrop(position: ServiceDraft['mobilePhotoAlignment']) {
  return {
    mobilePhotoAlignment: typeof position === 'string' ? position : null,
    mobilePhotoFocus: typeof position === 'object' ? position : null,
  };
}

function serviceValues(draft: ServiceDraft) {
  const { copy } = draft;
  const languageValues = (language: Language) => ({
    title: copy[language].title.trim(),
    shortDescription: copy[language].shortDescription.trim(),
    description: copy[language].description.trim(),
    points: copy[language].points.map(point => point.trim()).filter(Boolean),
    duration: copy[language].duration?.trim() ?? '',
    priceRange: copy[language].priceRange?.trim() ?? '',
    details: copy[language].details?.trim() ?? '',
    tariffs: copy[language].tariffs ?? [],
    goodToKnow: copy[language].goodToKnow?.trim() ?? '',
  });
  return { ...draft, ...phoneCrop(draft.mobilePhotoAlignment), bookingUrl: draft.bookingUrl.trim() || null,
    copy: { fr: languageValues('fr'), en: languageValues('en') } };
}

function EditableService({ card, enabledLanguages, primaryLanguage, readOnly, onChanged, read }: {
  card: AdminServiceCard | null;
  enabledLanguages: readonly Language[];
  primaryLanguage: Language;
  readOnly: boolean;
  onChanged: () => Promise<void>;
  read?: () => Promise<AdminServiceCard>;
}) {
  const { i18n, t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const translate = (language: Language, key: string) => i18n.getFixedT(language)(key);
  const fieldsOf = (row: AdminServiceCard | null): ServiceDraft => ({
    bookingUrl: row?.bookingUrl ?? '', copy: row?.copy ?? defaultCopy(row, translate),
    enabled: row?.enabled ?? false, showOnHome: row?.showOnHome ?? false, photoAlignment: row?.photoAlignment ?? 'center',
    mobilePhotoAlignment: row?.mobilePhotoFocus ?? row?.mobilePhotoAlignment ?? null,
  });
  const editor = useCatalogDraft(`session:${card?.id ?? 'new'}`, card, fieldsOf, readOnly, busy,
    undefined, reconcileServiceDraft);
  const { fields: draft, dirty } = editor;
  const { copy, enabled, showOnHome, photoAlignment } = draft;
  const { mobilePhotoAlignment, mobilePhotoFocus } = phoneCrop(draft.mobilePhotoAlignment);
  const conflictLabel = (path: string) => {
    const [group, language, field] = path.split('.');
    if (group === 'copy') return t(`admin.serviceEditor.${field === 'points' ? 'inclusions' : field}`) + ' · ' + language?.toUpperCase();
    const key = group === 'photoAlignment' ? 'desktopAlignment' : group === 'mobilePhotoAlignment' ? 'mobileAlignment' : group;
    return t(`admin.serviceEditor.${key}`);
  };
  // A catalog can contain 40 services. Mount the inputs and photo previews
  // on the first expansion, then retain them through collapse and upload.
  const [opened, setOpened] = useState(!card);
  const setField = <Field extends keyof ServiceDraft>(field: Field, value: ServiceDraft[Field]) => {
    editor.change({ ...draft, [field]: value });
    setSuccess(false);
  };
  const bookingUrl = draft.bookingUrl.trim() || null;
  const bookingInvalid = bookingUrl !== null && !ServiceBookingUrlSchema.safeParse(bookingUrl).success;
  const previewCard = card ? { ...card, copy, photoAlignment, mobilePhotoAlignment, mobilePhotoFocus } : null;
  const [error, setError] = useState(false);
  const [success, setSuccess] = useState(false);
  const [photoSaved, setPhotoSaved] = useState(false);
  const [compression, setCompression] = useState<MarketingPhotoCompression>('balanced');

  const updateCopy = (language: Language, field: 'title' | 'shortDescription' | 'description' | 'duration' | 'priceRange' | 'details' | 'goodToKnow' | number, value: string) => {
    const nextLanguage = { ...copy[language] };
    if (typeof field === 'number') {
      const points = [...nextLanguage.points];
      points[field] = value;
      nextLanguage.points = points;
    } else nextLanguage[field] = value;
    setField('copy', { ...copy, [language]: nextLanguage });
  };

  const tariffCount = Math.max(copy.fr.tariffs?.length ?? 0, copy.en.tariffs?.length ?? 0);
  // Earlier catalogs could have a shorter list in one language. Completing a
  // missing translation must retain the package ID from the other language.
  const tariffsFor = (language: Language) => Array.from({ length: tariffCount }, (_, index) =>
    copy[language].tariffs?.[index] ?? {
      id: copy[language === 'fr' ? 'en' : 'fr'].tariffs?.[index]?.id, name: '', price: '', summary: '',
    });
  const updateTariff = (language: Language, index: number, field: 'name' | 'price' | 'summary', value: string) => {
    const tariffs = tariffsFor(language);
    tariffs[index] = { ...(tariffs[index] ?? { name: '', price: '', summary: '' }), [field]: value };
    setField('copy', { ...copy, [language]: { ...copy[language], tariffs } });
  };
  const resizeTariffs = (removeIndex?: number, moveTo?: number) => {
    if (removeIndex === undefined && tariffCount >= MAX_SERVICE_TARIFFS) return;
    const updateLanguage = (language: Language) => {
      const tariffs = tariffsFor(language);
      if (removeIndex === undefined) tariffs.push({ name: '', price: '', summary: '' });
      else {
        const [removed] = tariffs.splice(removeIndex, 1);
        if (removed && moveTo !== undefined) tariffs.splice(moveTo, 0, removed);
      }
      return { ...copy[language], tariffs };
    };
    setField('copy', { fr: updateLanguage('fr'), en: updateLanguage('en') });
  };

  const write = async (row: AdminServiceCard | null, value: ServiceDraft) => {
    const normalized = serviceValues(value);
    const headers = { 'Content-Type': 'application/json' };
    if (!row) {
      const create = ServiceCreateSchema.parse({ ...normalized.copy, bookingUrl: normalized.bookingUrl });
      return apiJson('/api/v1/admin/services', AdminServiceCardSchema, {
        method: 'POST', headers, body: JSON.stringify(create),
      });
    }
    const changes = catalogChanges(serviceValues(fieldsOf(row)), normalized);
    if (!Object.keys(changes).length) return row;
    // The two coordinates are one choice, even if the editor moved just one slider.
    if (changes.mobilePhotoFocus) changes.mobilePhotoFocus = normalized.mobilePhotoFocus;
    // Materialize the bilingual fallback only when the first text field is actually edited.
    if (!row.copy && changes.copy) changes.copy = ServiceCopySchema.parse(normalized.copy);
    const patch = ServiceCardUpdateSchema.parse({ ...changes, expectedRevision: row.revision });
    return apiJson(`/api/v1/admin/services/${row.id}`, AdminServiceCardSchema, {
      method: 'PATCH', headers, body: JSON.stringify(patch),
    });
  };

  const save = async () => {
    if (readOnly || busy || bookingInvalid || editor.conflict) return;
    setBusy(true); setError(false); setSuccess(false);
    try {
      if (await editor.save(write, read)) {
        await onChanged();
        setSuccess(true);
      }
    } catch { setError(true); } finally { setBusy(false); }
  };

  const reset = async () => {
    if (!card?.isBuiltin || readOnly || busy || editor.conflict || !editor.isCurrent()) return;
    setBusy(true); setError(false); setSuccess(false);
    try {
      await apiJson(`/api/v1/admin/services/${card.id}/reset`, AdminServiceCardSchema, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ServiceResetSchema.parse({ expectedRevision: card.revision })),
      });
      if (!editor.isCurrent()) return;
      editor.clear();
      await onChanged();
      setSuccess(true);
    } catch (error) {
      setError(true);
      if (error instanceof CatalogRevisionConflict && editor.isCurrent()) await onChanged();
    } finally { setBusy(false); }
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !card || readOnly || busy) return;
    setBusy(true);
    setError(false);
    setSuccess(false);
    setPhotoSaved(false);
    try {
      await uploadMarketingPhoto(file, { kind: 'service', id: card.id }, compression);
      await onChanged();
      setPhotoSaved(true);
    } catch { setError(true); } finally { setBusy(false); }
  };

  const label = card?.copy?.[primaryLanguage].title || (card?.isBuiltin
    ? translate(primaryLanguage, `gallery.servicesPage.${card.id}.title`)
    : copy[primaryLanguage].title || t('admin.serviceEditor.newService'));
  const saveLabel = card ? t('admin.serviceEditor.save') : t('admin.serviceEditor.create');
  return <details className="admin-service-editor" open={!card}
    onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <summary onClick={() => setOpened(true)}>{label}
      {siteProfile.home.layout === 'studio' && card?.isBuiltin ? <>
        {!card.imageRevision ? <span className="studio-sample">{t('admin.serviceEditor.examplePhoto')}</span> : null}
        {!card.copy ? <span className="studio-sample">{t('admin.serviceEditor.exampleCopy')}</span> : null}
      </> : null}
      {card && !card.enabled && !card.showOnHome ? ` · ${t('admin.serviceEditor.hidden')}` : ''}</summary>
    {opened ? <div className="admin-service-editor__fields">
      <CatalogDraftConflict busy={busy} labels={editor.conflicts.map(conflictLabel)} resolve={editor.resolve} />
      <fieldset className="admin-event-form__fields" disabled={busy || readOnly || editor.conflict}>
      {(['title', 'shortDescription', 'description'] as const).map((field) => <LocalizedTextField saveLabel={saveLabel}
        enabledLanguages={enabledLanguages} key={field} label={t(`admin.serviceEditor.${field}`)}
        languages={LanguageSchema.options} maxLength={field === 'title' ? 120 : field === 'shortDescription' ? 180 : MAX_SERVICE_DESCRIPTION_LENGTH}
        multiline={field === 'description'} onChange={(language, value) => updateCopy(language, field, value)}
        primaryLanguage={primaryLanguage} values={{ fr: copy.fr[field], en: copy.en[field] }} />)}
      {Array.from({ length: MAX_SERVICE_INCLUSIONS }, (_, index) => <LocalizedTextField saveLabel={saveLabel} enabledLanguages={enabledLanguages} key={index}
        label={t('admin.serviceEditor.point', { number: index + 1 })} languages={LanguageSchema.options}
        maxLength={200} onChange={(language, value) => updateCopy(language, index, value)} primaryLanguage={primaryLanguage}
        values={{ fr: copy.fr.points[index] ?? '', en: copy.en.points[index] ?? '' }} />)}
      {(['duration', 'priceRange', 'details'] as const).map((field) => <LocalizedTextField saveLabel={saveLabel}
        enabledLanguages={enabledLanguages} key={field} label={t(`admin.serviceEditor.${field}`)}
        languages={LanguageSchema.options} maxLength={field === 'duration' ? 120 : field === 'priceRange' ? 160 : 2000}
        multiline={field === 'details'} onChange={(language, value) => updateCopy(language, field, value)}
        primaryLanguage={primaryLanguage} values={{ fr: copy.fr[field] ?? '', en: copy.en[field] ?? '' }} />)}
      <Input type="url" autoComplete="off" maxLength={2048} disabled={busy || readOnly}
        label={t('admin.serviceEditor.bookingUrl')} hint={t('admin.serviceEditor.bookingHint')}
        {...(bookingInvalid ? { error: t('admin.serviceEditor.bookingInvalid') } : {})}
        value={draft.bookingUrl} onChange={(event) => { setField('bookingUrl', event.target.value); }} />
      <fieldset className="admin-service-framing" disabled={busy || readOnly}>
        <legend>{t('admin.serviceEditor.tariffs')}</legend>
        <p className="field__hint">{t('admin.serviceEditor.tariffsHint')}</p>
        {Array.from({ length: tariffCount }, (_, index) => <fieldset className="admin-service-framing" key={index}>
          <legend>{t('admin.serviceEditor.tariffNumber', { number: index + 1 })}</legend>
          {(['name', 'price', 'summary'] as const).map((field) => <LocalizedTextField saveLabel={saveLabel}
            key={field} enabledLanguages={enabledLanguages} languages={LanguageSchema.options} required
            label={t(`admin.serviceEditor.tariff${field === 'name' ? 'Name' : field === 'price' ? 'Price' : 'Summary'}`, { number: index + 1 })}
            maxLength={field === 'name' ? 120 : field === 'price' ? 160 : 600} multiline={field === 'summary'}
            onChange={(language, value) => updateTariff(language, index, field, value)} primaryLanguage={primaryLanguage}
            values={{ fr: copy.fr.tariffs?.[index]?.[field] ?? '', en: copy.en.tariffs?.[index]?.[field] ?? '' }} />)}
          <Button variant="secondary" disabled={index === 0} onClick={() => resizeTariffs(index, index - 1)}>
            {t('admin.serviceEditor.moveTariffUp', { number: index + 1 })}
          </Button>
          <Button variant="secondary" disabled={index === tariffCount - 1} onClick={() => resizeTariffs(index, index + 1)}>
            {t('admin.serviceEditor.moveTariffDown', { number: index + 1 })}
          </Button>
          <Button variant="secondary" onClick={() => resizeTariffs(index)}>{t('admin.serviceEditor.removeTariff', { number: index + 1 })}</Button>
        </fieldset>)}
        <Button variant="secondary" disabled={tariffCount >= MAX_SERVICE_TARIFFS} onClick={() => resizeTariffs()}>{t('admin.serviceEditor.addTariff')}</Button>
      </fieldset>
      <LocalizedTextField saveLabel={saveLabel} enabledLanguages={enabledLanguages} languages={LanguageSchema.options}
        label={t('admin.serviceEditor.goodToKnow')} maxLength={1000} multiline primaryLanguage={primaryLanguage}
        values={{ fr: copy.fr.goodToKnow ?? '', en: copy.en.goodToKnow ?? '' }}
        onChange={(language, value) => updateCopy(language, 'goodToKnow', value)} />
      {card ? <>
        <label className="admin-settings-services__option"><input checked={enabled} disabled={readOnly} onChange={(event) => setField('enabled', event.target.checked)} type="checkbox" /><span>{t('admin.serviceEditor.enabled')}</span></label>
        <label className="admin-settings-services__option"><input checked={showOnHome} disabled={readOnly} onChange={(event) => setField('showOnHome', event.target.checked)} type="checkbox" /><span>{t('admin.serviceEditor.showOnHome')}</span></label>
        <PhotoCompressionField disabled={busy || readOnly} onChange={setCompression} value={compression} />
        <label className="field"><span className="field__label">{t('admin.serviceEditor.photo')}</span>
          <input accept="image/jpeg,image/png,image/webp" className="field__input" disabled={busy || readOnly} onChange={(event) => { void upload(event); }} type="file" />
        </label>
        <fieldset className="admin-service-framing" disabled={busy || readOnly}>
          <legend>{t('admin.serviceEditor.framing')}</legend>
          <p className="field__hint">{t('admin.serviceEditor.framingHint')}</p>
          <Select label={t('admin.serviceEditor.desktopAlignment')} value={photoAlignment} onChange={(event) => {
            setField('photoAlignment', ServicePhotoAlignmentSchema.parse(event.target.value));
          }}>
            {ServicePhotoAlignmentSchema.options.map((alignment) => <option key={alignment} value={alignment}>{t(`admin.serviceEditor.alignment.${alignment}`)}</option>)}
          </Select>
          <Select label={t('admin.serviceEditor.mobileAlignment')} value={mobilePhotoFocus ? 'custom' : mobilePhotoAlignment ?? ''} onChange={(event) => {
            const next = event.target.value;
            setField('mobilePhotoAlignment', next === 'custom' ? { x: 50, y: 50 } : next === '' ? null : ServicePhotoAlignmentSchema.parse(next));
          }}>
            <option value="">{t('admin.serviceEditor.sameAlignment')}</option>
            {ServicePhotoAlignmentSchema.options.map((alignment) => <option key={alignment} value={alignment}>{t(`admin.serviceEditor.alignment.${alignment}`)}</option>)}
            <option value="custom">{t('admin.serviceEditor.customFocus')}</option>
          </Select>
          {mobilePhotoFocus ? <>
            <p className="field__hint">{t('admin.serviceEditor.customFocusHint')}</p>
            {(['x', 'y'] as const).map(axis => <label className="admin-service-framing__axis" key={axis}>
              <span>{t(`admin.serviceEditor.focus_${axis}`)} · {mobilePhotoFocus[axis]} %</span>
              <input aria-label={t(`admin.serviceEditor.focus_${axis}`)} aria-valuetext={`${mobilePhotoFocus[axis]} %`}
                max={100} min={0} onChange={event => setField('mobilePhotoAlignment', {
                  ...mobilePhotoFocus, [axis]: event.currentTarget.valueAsNumber,
                })} step={1} type="range" value={mobilePhotoFocus[axis]} />
            </label>)}
          </> : null}
          {previewCard ? <div className="admin-service-framing__previews">
            <figure><figcaption>{t('admin.serviceEditor.desktopPreview')}</figcaption>
              <div className="admin-service-framing__default"><ServicePhoto card={previewCard} className="admin-service-editor__preview" sizes="320px" framing="desktop" immediate /></div>
            </figure>
            <SessionPhonePreview card={previewCard} />
          </div> : null}
        </fieldset>
        {!card.isBuiltin && !card.imageRevision ? <p className="field__hint">{t('admin.serviceEditor.photoRequired')}</p> : null}
      </> : null}
      </fieldset>
      <div className="admin-service-editor__actions">
        <Button disabled={busy || readOnly || editor.conflict || !dirty} onClick={() => { void save(); }}>{saveLabel}</Button>
        {card?.isBuiltin ? <Button disabled={busy || readOnly || editor.conflict} onClick={() => { void reset(); }} variant="secondary">{t('admin.settings.restoreExample')}</Button> : null}
      </div>
      {error ? <p role="alert">{t('admin.serviceEditor.error')}</p> : null}
      {success && !dirty ? <p role="status">{t('admin.serviceEditor.saved')}</p> : null}
      {photoSaved ? <p role="status">{t('admin.serviceEditor.photoSaved')}</p> : null}
      {dirty ? <p role="status">{t('admin.serviceEditor.unsaved')}</p> : null}
    </div> : null}
  </details>;
}

export function ServiceCatalogEditor({ enabledLanguages, primaryLanguage, readOnly }: {
  enabledLanguages: readonly Language[]; primaryLanguage: Language; readOnly: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const services = useQuery({ queryFn: () => apiJson('/api/v1/admin/services', AdminServiceCardsSchema), queryKey: ['admin-services'] });
  const [adding, setAdding] = useState(false);
  const [orderError, setOrderError] = useState(false);
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-services'] }),
      queryClient.invalidateQueries({ queryKey: ['public-services'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-site-settings'] }),
      queryClient.invalidateQueries({ queryKey: ['public-site-settings'] }),
    ]);
  };
  if (services.isPending) return <Spinner label={t('admin.serviceEditor.loading')} />;
  if (services.isError || !services.data) return <CatalogReadError error={services.error}
    message={t('admin.serviceEditor.error')} retry={() => { void services.refetch(); }} />;
  const ordered = [...services.data].sort((left, right) => left.sortOrder - right.sortOrder || left.id.localeCompare(right.id));
  const eligible = ordered.filter((card) => card.showOnHome);
  const readCard = async (id: string) => {
    const result = await services.refetch({ throwOnError: true });
    return AdminServiceCardSchema.parse(result.data?.find(row => row.id === id));
  };
  const move = async (index: number, direction: -1 | 1) => {
    const first = ordered[index];
    const second = ordered[index + direction];
    if (!first || !second || readOnly) return;
    setOrderError(false);
    try {
      const patch = ServiceCardUpdateSchema.parse({ expectedRevision: first.revision,
        swapWith: { id: second.id, expectedRevision: second.revision } });
      await apiJson(`/api/v1/admin/services/${first.id}`, AdminServiceCardSchema, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      });
    } catch { setOrderError(true); }
    await refresh();
  };
  return <div className="admin-service-catalog">
    <p className="admin-card__description">{t('admin.serviceEditor.homeSummary', { count: eligible.length })}</p>
    <ol className="admin-service-catalog__list">
      {ordered.map((card, index) => <li key={card.id}>
        <div className="admin-service-catalog__order">
          <span>{card.showOnHome ? t('admin.serviceEditor.onHome') : ''}</span>
          <Button aria-label={t('admin.serviceEditor.moveUp', { name: card.copy?.[primaryLanguage].title ?? t(`gallery.servicesPage.${card.id}.title`) })}
            disabled={index === 0 || readOnly} onClick={() => { void move(index, -1); }} variant="secondary">↑</Button>
          <Button aria-label={t('admin.serviceEditor.moveDown', { name: card.copy?.[primaryLanguage].title ?? t(`gallery.servicesPage.${card.id}.title`) })}
            disabled={index === ordered.length - 1 || readOnly} onClick={() => { void move(index, 1); }} variant="secondary">↓</Button>
        </div>
        <EditableService card={card} read={() => readCard(card.id)} enabledLanguages={enabledLanguages} onChanged={refresh} primaryLanguage={primaryLanguage} readOnly={readOnly} />
      </li>)}
    </ol>
    {orderError ? <p role="alert">{t('admin.serviceEditor.error')}</p> : null}
    {adding ? <EditableService card={null} enabledLanguages={enabledLanguages} onChanged={async () => { setAdding(false); await refresh(); }} primaryLanguage={primaryLanguage} readOnly={readOnly} />
      : <Button disabled={readOnly || ordered.length >= MAX_SITE_SERVICES} onClick={() => setAdding(true)} variant="secondary">{t('admin.serviceEditor.add')}</Button>}
  </div>;
}
