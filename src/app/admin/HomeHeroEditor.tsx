import { apiFetch } from '../apiFetch';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { AdminSiteSettingsSchema, HomeHeroCopySchema, HomeHeroDestinationSchema, LanguageSchema } from '../../shared/schemas';
import type { AdminSiteSettings, HomeHeroCopy, Language } from '../../shared/schemas';
import { homeHeroSources, homePhoneFocus } from '../../shared/homeHeroPhoto';
import { SERVICE_VARIANT_WIDTHS } from '../../shared/constants';
import { ServicePhotoAlignmentSchema } from '../../shared/schemas/services';
import { Button, ProgressivePhoto, Select } from '../components';
import { siteProfile } from '../public/siteProfile';
import { LocalizedTextField } from './LocalizedTextField';
import { useAdminDraft } from './useAdminDraft';
import { uploadMarketingPhoto } from './uploadMarketingPhoto';
import { PhotoCompressionField } from './PhotoCompressionField';
import type { MarketingPhotoCompression } from '../../browser/images/marketingCompression';

async function apiJson<T>(url: string, schema: { parse(value: unknown): T }, init?: RequestInit): Promise<T> {
  const response = await apiFetch(url, { credentials: 'same-origin', ...init });
  if (!response.ok) throw new Error(`Home hero request returned ${response.status}`);
  return schema.parse(await response.json());
}

function defaultCopy(translate: (language: Language, key: string) => string): HomeHeroCopy {
  const languageCopy = (language: Language) => ({
    label: translate(language, 'gallery.heroEyebrow'),
    title: translate(language, 'gallery.heroTitle'),
    description: translate(language, 'gallery.heroLead'),
    caption: translate(language, 'gallery.heroArtCaption'),
    imageAlt: translate(language, 'gallery.heroImageAlt'),
  });
  return {
    fr: languageCopy('fr'), en: languageCopy('en'),
    buttons: [
      { labels: { fr: translate('fr', siteProfile.home.primaryAction.labelKey), en: translate('en', siteProfile.home.primaryAction.labelKey) },
        href: siteProfile.home.primaryAction.href as HomeHeroCopy['buttons'][number]['href'], variant: 'primary' },
      { labels: { fr: translate('fr', siteProfile.home.secondaryAction.labelKey), en: translate('en', siteProfile.home.secondaryAction.labelKey) },
        href: siteProfile.home.secondaryAction.href as HomeHeroCopy['buttons'][number]['href'], variant: 'secondary' },
    ],
  };
}

type HeroField = keyof HomeHeroCopy['fr'];
const fields: readonly { key: HeroField; maxLength: number; multiline?: boolean }[] = [
  { key: 'label', maxLength: 120 }, { key: 'title', maxLength: 120 },
  { key: 'description', maxLength: 500, multiline: true },
  { key: 'imageAlt', maxLength: 180 }, { key: 'caption', maxLength: 120 },
];

export function HomeHeroEditor({ settings, enabledLanguages, primaryLanguage, readOnly, sharingOnly = false }: {
  sharingOnly?: boolean;
  settings: AdminSiteSettings;
  enabledLanguages: readonly Language[];
  primaryLanguage: Language;
  readOnly: boolean;
}) {
  const { i18n, t } = useTranslation();
  const queryClient = useQueryClient();
  const translate = (language: Language, key: string) => i18n.getFixedT(language)(key);
  const { value: copy, setValue: setCopy, dirty, markSaved } = useAdminDraft<HomeHeroCopy>(
    'home-introduction', settings.homeHeroCopy ?? defaultCopy(translate), !readOnly && !sharingOnly);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'error' | 'photoError' | 'photoTooSmall' | null>(null);
  const [saved, setSaved] = useState<'text' | 'photo' | null>(null);
  const [compression, setCompression] = useState<MarketingPhotoCompression>('balanced');
  const [previewLanguage, setPreviewLanguage] = useState(primaryLanguage);
  const previewCaption = copy[previewLanguage].caption.trim();
  const studio = siteProfile.home.layout === 'studio';
  const demoAvailable = siteProfile.demo.enabled && settings.galleryDirectoryEnabled;
  const destinations = HomeHeroDestinationSchema.options.filter((destination) =>
    (!studio || !['#demo', '#demo-gallery', '#installation', '#galleries'].includes(destination))
    && (destination !== '/e/find-your-photos/find' || siteProfile.home.primaryAction.href === destination));
  const updateField = (language: Language, field: HeroField, value: string) => {
    setCopy((previous) => ({ ...previous, [language]: { ...previous[language], [field]: value } }));
    setSaved(null);
  };
  const updateButton = (index: number, change: Partial<HomeHeroCopy['buttons'][number]>) => {
    setCopy((previous) => ({ ...previous, buttons: previous.buttons.map((button, position) => position === index ? { ...button, ...change } : button) }));
    setSaved(null);
  };
  const addButton = () => {
    setCopy((previous) => ({ ...previous, buttons: [...previous.buttons, { labels: { fr: '', en: '' }, href: '/contact', variant: 'secondary' }] }));
    setSaved(null);
  };
  const removeButton = (index: number) => {
    setCopy((previous) => ({ ...previous, buttons: previous.buttons.filter((_, position) => position !== index) }));
    setSaved(null);
  };
  const refresh = async (result?: AdminSiteSettings) => {
    if (result) queryClient.setQueryData(['admin-site-settings'], result);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-site-settings'] }),
      queryClient.invalidateQueries({ queryKey: ['public-site-settings'] }),
    ]);
  };
  const save = async () => {
    if (busy || readOnly) return;
    const normalized = {
      ...copy,
      fr: Object.fromEntries(Object.entries(copy.fr).map(([key, value]) => [key, value.trim()])),
      en: Object.fromEntries(Object.entries(copy.en).map(([key, value]) => [key, value.trim()])),
      buttons: copy.buttons.map((button) => ({ ...button, labels: { fr: button.labels.fr.trim(), en: button.labels.en.trim() } })),
    };
    const parsed = HomeHeroCopySchema.safeParse(normalized);
    setError(null); setSaved(null);
    if (!parsed.success) { setError('error'); return; }
    setBusy(true);
    try {
      const result = await apiJson('/api/v1/admin/site/home-hero', AdminSiteSettingsSchema, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data),
      });
      // A later keystroke may already be part of the next draft.
      setCopy((current) => current === copy ? parsed.data : current);
      markSaved(parsed.data);
      await refresh(result);
      setSaved('text');
    } catch { setError('error'); } finally { setBusy(false); }
  };
  const reset = async () => {
    if (busy || readOnly) return;
    setBusy(true); setError(null); setSaved(null);
    try {
      const result = await apiJson('/api/v1/admin/site/home-hero/reset', AdminSiteSettingsSchema, { method: 'POST' });
      const defaults = defaultCopy(translate);
      setCopy((current) => current === copy ? defaults : current);
      markSaved(defaults);
      await refresh(result);
      setSaved('text');
    } catch { setError('error'); } finally { setBusy(false); }
  };
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || busy || readOnly) return;
    setBusy(true); setError(null); setSaved(null);
    try {
      await uploadMarketingPhoto(file, { kind: 'home-hero' }, compression);
      await refresh();
      setSaved('photo');
    } catch (cause) {
      setError(cause instanceof Error && cause.message === 'HOME_HERO_IMAGE_TOO_SMALL' ? 'photoTooSmall' : 'photoError');
    } finally { setBusy(false); }
  };
  const photoInput = <>
    <PhotoCompressionField disabled={busy || readOnly} onChange={setCompression} value={compression} />
    <label className="field"><span className="field__label">{t(sharingOnly ? 'admin.homeHero.slides.fallback' : 'admin.homeHero.photo')}</span>
      <span className="field__hint">{t('admin.homeHero.minimum', { width: SERVICE_VARIANT_WIDTHS.large })}</span>
      <input accept="image/jpeg,image/png,image/webp" className="field__input" disabled={busy || readOnly} onChange={(event) => { void upload(event); }} type="file" />
    </label>
    {error && error !== 'error' ? <p role="alert">{t(`admin.homeHero.${error}`, { width: SERVICE_VARIANT_WIDTHS.large })}</p> : null}
    {saved === 'photo' ? <p role="status">{t(sharingOnly ? 'admin.homeHero.slides.published' : 'admin.homeHero.photoSaved')}</p> : null}
  </>;
  const photoPreview = <ProgressivePhoto alt="" className="admin-service-editor__preview"
    sizes="320px" src={`/home-hero-image/preview?v=${settings.homeHeroImageRevision ?? 0}`} />;
  if (sharingOnly) return <details className="admin-service-editor">
    <summary>{t('admin.homeHero.slides.fallback')}</summary>
    <div className="admin-service-editor__fields">
      <p className="field__hint">{t('admin.homeHero.slides.fallbackHint')}</p>
      {photoInput}
      {photoPreview}
    </div>
  </details>;
  return <details className="admin-service-editor">
    <summary>{t('admin.homeHero.sectionTitle')}</summary>
    <div className="admin-service-editor__fields">
      <p className="admin-card__description">{t('admin.homeHero.hint')}</p>
      {fields.map(({ key, maxLength, multiline }) => <LocalizedTextField saveLabel={t('admin.homeHero.save')}
        enabledLanguages={enabledLanguages} key={key} label={t(`admin.homeHero.${key}`)}
        languages={LanguageSchema.options} maxLength={maxLength} multiline={multiline ?? false}
        onChange={(language, value) => updateField(language, key, value)} primaryLanguage={primaryLanguage}
        values={{ fr: copy.fr[key], en: copy.en[key] }} />)}
      <div className="admin-home-hero-buttons">
        <h3>{t('admin.homeHero.buttons')}</h3>
        {copy.buttons.map((button, index) => <div className="admin-home-hero-buttons__item" key={index}>
          <LocalizedTextField saveLabel={t('admin.homeHero.save')} enabledLanguages={enabledLanguages} label={t('admin.homeHero.buttonText', { number: index + 1 })}
            languages={LanguageSchema.options} maxLength={60} onChange={(language, value) => updateButton(index, { labels: { ...button.labels, [language]: value } })}
            primaryLanguage={primaryLanguage} required values={button.labels} />
          <Select disabled={busy || readOnly} label={t('admin.homeHero.buttonDestination', { number: index + 1 })}
            onChange={(event) => updateButton(index, { href: event.target.value as HomeHeroCopy['buttons'][number]['href'] })} value={button.href}>
            {!destinations.includes(button.href) ? <option disabled value={button.href}>{button.href}</option> : null}
            {destinations.map((destination) => {
              const unavailable = (destination === '#demo' || destination === '#demo-gallery') && !demoAvailable;
              const label = unavailable ? 'demoUnavailable'
                : destination === '#demo-gallery' ? 'demoGallery'
                : destination.replaceAll('/', '_').replace('#', 'section_');
              return <option disabled={unavailable || (!settings.galleryDirectoryEnabled
                && (destination === '/galleries' || destination === '#galleries' || destination.startsWith('/e/')))}
                key={destination} value={destination}>{t(`admin.homeHero.destinations.${label}`)}</option>;
            })}
          </Select>
          {demoAvailable && button.href === '#demo' ? <p className="field__hint">{t('admin.homeHero.demoDestinationHint')}</p> : null}
          <Select disabled={busy || readOnly} label={t('admin.homeHero.buttonStyle', { number: index + 1 })}
            onChange={(event) => updateButton(index, { variant: event.target.value as HomeHeroCopy['buttons'][number]['variant'] })} value={button.variant}>
            <option value="primary">{t('admin.homeHero.primaryStyle')}</option>
            <option value="secondary">{t('admin.homeHero.secondaryStyle')}</option>
          </Select>
          <Button disabled={busy || readOnly} onClick={() => removeButton(index)} variant="secondary">{t('admin.homeHero.removeButton', { number: index + 1 })}</Button>
        </div>)}
        <Button disabled={busy || readOnly || copy.buttons.length >= 6} onClick={addButton} variant="secondary">{t('admin.homeHero.addButton')}</Button>
      </div>
      {photoInput}
      {studio ? <>
        <Select disabled={busy || readOnly} label={t('admin.serviceEditor.mobileAlignment')}
          onChange={event => {
            const value = event.target.value;
            setCopy(previous => ({ ...previous, mobilePhotoAlignment: value ? ServicePhotoAlignmentSchema.parse(value) : undefined }));
            setSaved(null);
          }} value={copy.mobilePhotoAlignment ?? ''}>
          <option value="">{t('admin.serviceEditor.sameAlignment')}</option>
          {ServicePhotoAlignmentSchema.options.map(alignment => <option key={alignment} value={alignment}>{t(`admin.serviceEditor.alignment.${alignment}`)}</option>)}
        </Select>
        <Select label={t('admin.homeHero.crop.language')} value={previewLanguage}
          onChange={event => setPreviewLanguage(LanguageSchema.parse(event.target.value))}>
          {LanguageSchema.options.map(language => <option key={language} value={language}>
            {t(`admin.homeHero.crop.${language}`)}
          </option>)}
        </Select>
        <div className="studio-crops">
          {(['standard', 'short'] as const).map(format =>
            <div key={format} className={`studio-crop studio-crop--${format}`}
              data-phone-focus={homePhoneFocus(copy.mobilePhotoAlignment, settings.homeHeroImageRevision)}>
              <p className="studio-crop__size">{t(`admin.homeHero.crop.${format}`)}</p>
              <figure lang={previewLanguage}>
                <div className="studio-crop__frame">
                  <ProgressivePhoto alt={copy[previewLanguage].imageAlt} height={853} sizes="360px"
                    sources={homeHeroSources(settings)} width={1280} />
                </div>
                {previewCaption ? <figcaption className="home-photo-caption">{previewCaption}</figcaption> : null}
              </figure>
            </div>)}
        </div>
      </> : photoPreview}
      <p className="field__hint">{t('admin.homeHero.photoHint')}</p>
      <div className="admin-service-editor__actions">
        <Button disabled={busy || readOnly} onClick={() => { void save(); }}>{t('admin.homeHero.save')}</Button>
        <Button disabled={busy || readOnly} onClick={() => { void reset(); }} variant="secondary">{t('admin.settings.restoreExample')}</Button>
      </div>
      {error === 'error' ? <p role="alert">{t('admin.homeHero.error')}</p> : null}
      {saved === 'text' && !dirty ? <p role="status">{t('admin.homeHero.saved')}</p> : null}
      {dirty ? <p className="field__hint">{t('admin.homeHero.unsavedText')}</p> : null}
    </div>
  </details>;
}
