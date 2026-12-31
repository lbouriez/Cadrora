import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { contactPhoneHref } from '../../shared/contactPhone';
import { AdminSiteSettingsSchema, LanguageSchema, ThemeModeSchema } from '../../shared/schemas';
import type { AdminSiteSettings, ContactCopy, Language } from '../../shared/schemas';
import { Button, Input, MultiSelect, Select, Spinner } from '../components';
import { homeHasGalleries as hasGallerySection, homePresentation, siteProfile } from '../public/siteProfile';
import { useAdminAccess } from './AdminAccessContext';
import { CatalogDraftConflict } from './CatalogDraftConflict';
import { catalogJson, useCatalogDraft } from './useCatalogDraft';
import { SettingsNavigation } from './SettingsNavigation';
import { decimalGigabytes, siteSettingsFields, siteSettingsInput, type SiteSettingsFields } from './siteSettingsFields';
import { CitySearch } from './CitySearch';
import { formatMediaStorage } from './formatMediaStorage';
import { LocalizedTextField } from './LocalizedTextField';
import { StudioLaunch } from './StudioLaunch';
import { ServiceCatalogEditor } from './ServiceCatalogEditor';
import { HomeSlidesPreview } from './HomeSlidesPreview';
import { HomeHeroEditor } from './HomeHeroEditor';
import { getAdminSiteSettings } from './adminSiteApi';

function conflictLabel(path: string) {
  const [group, , field] = path.split('.');
  if (group === 'contactCopy') return `contactCopy.${field}`;
  if (group === 'siteCopy') return field === 'description' ? 'siteDescription' : 'footerTagline';
  const names: Record<string, string> = {
    aboutEnabled: 'aboutPageEnabled', defaultLanguage: 'language', enabledLanguages: 'languages',
    homeGalleryLimit: 'homeGalleriesLimit', mapRadiusKm: 'mapRadius', storageLimitGb: 'storageLimit',
  };
  return names[path] ?? path;
}

export function AdminSiteSettingsPage() {
  const { t } = useTranslation();
  const settings = useQuery({ queryFn: getAdminSiteSettings, queryKey: ['admin-site-settings'] });
  if (!settings.data) return settings.isPending
    ? <Spinner label={t('admin.settings.loading')} /> : <p role="alert">{t('admin.settings.error')}</p>;
  return <SiteSettingsForm settings={settings.data} read={async () => {
    const result = await settings.refetch({ throwOnError: true });
    return AdminSiteSettingsSchema.parse(result.data);
  }} />;
}

function SiteSettingsForm({ settings, read }: { settings: AdminSiteSettings; read: () => Promise<AdminSiteSettings> }) {
  const { i18n, t } = useTranslation();
  const { readOnly } = useAdminAccess();
  const queryClient = useQueryClient();
  // Keep the form disabled through the conflict read and the one permitted retry.
  const update = useMutation({ mutationFn: (save: () => Promise<boolean>) => save() });
  const formError = update.error?.message === 'INVALID_SETTINGS';
  const draft = useCatalogDraft('site-settings', settings, siteSettingsFields, readOnly, update.isPending);
  // Read-only visitors can try the controls without ever retaining a draft.
  const [demo, setDemo] = useState<Partial<SiteSettingsFields>>({});
  const fields = readOnly ? { ...draft.fields, ...demo } : draft.fields;
  const { defaultLanguage, enabledLanguages, galleryDirectoryEnabled, contactCopy: contactText, siteCopy: siteCopyDraft } = fields;
  const phoneAsText = fields.contactPhone.trim() && !contactPhoneHref(fields.contactPhone);
  const storageUsage = formatMediaStorage(settings.usage.storageBytes, i18n.language);
  const adminLanguage = i18n.resolvedLanguage?.startsWith('en') ? 'en' : 'fr';
  const primaryLanguage = enabledLanguages.includes(adminLanguage) ? adminLanguage : defaultLanguage;
  const change = (patch: Partial<SiteSettingsFields>) => {
    if (update.isError || update.isSuccess) update.reset();
    if (readOnly) setDemo(previous => ({ ...previous, ...patch }));
    else draft.change(patch);
  };
  const text = (key: 'siteName' | 'contactAddress' | 'contactEmail' | 'contactPhone' | 'serviceArea'
    | 'analyticsMeasurementId' | 'mapLatitude' | 'mapLongitude' | 'mapRadiusKm' | 'storageLimitGb' | 'faceLimit' | 'homeGalleryLimit') => ({
    name: key, value: fields[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => change({ [key]: event.target.value }),
  });
  const checkbox = (key: 'constructionNoticeEnabled' | 'galleryDirectoryEnabled' | 'sessionsPageEnabled' | 'aboutEnabled' | 'homeGalleriesEnabled') => ({
    name: key, checked: fields[key], type: 'checkbox' as const,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => change({ [key]: event.target.checked }),
  });
  const changeCopy = (field: keyof SiteSettingsFields['siteCopy'][Language], language: Language, value: string) => {
    change({ siteCopy: { ...siteCopyDraft, [language]: { ...siteCopyDraft[language], [field]: value } } });
  };
  const contactField = (field: keyof ContactCopy['fr'], maxLength: number) => (
    <LocalizedTextField enabledLanguages={enabledLanguages} label={t(`admin.settings.contactCopy.${field}`)}
      languages={LanguageSchema.options} maxLength={maxLength} multiline={field === 'introduction'}
      onChange={(language, value) => {
        change({ contactCopy: { ...contactText, [language]: { ...contactText[language], [field]: value } } });
      }}
      primaryLanguage={primaryLanguage} saveLabel={t('admin.settings.save')}
      values={{ fr: contactText.fr[field], en: contactText.en[field] }} />
  );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (readOnly || draft.conflict || update.isPending) return;
    // Home and session drafts have their own save buttons and schemas.
    const controls = event.currentTarget.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      'input:invalid, select:invalid, textarea:invalid',
    );
    for (const field of controls) {
      if (!field.closest('.admin-service-editor, .admin-service-catalog') && !field.reportValidity()) return;
    }
    update.mutate(() => draft.save(async (row, value) => {
      const input = siteSettingsInput(row, value);
      if (!input.success) throw new Error('INVALID_SETTINGS');
      const result = await catalogJson('/api/v1/admin/site', AdminSiteSettingsSchema, {
        body: JSON.stringify(input.data), headers: { 'Content-Type': 'application/json' }, method: 'PATCH',
      });
      if (draft.isCurrent()) {
        queryClient.setQueryData(['admin-site-settings'], result);
        void queryClient.invalidateQueries({ queryKey: ['public-site-settings'] });
      }
      return result;
    }, read));
  };

  return (
    <section aria-labelledby="admin-site-settings-title" className="admin-card admin-site-settings">
      <SettingsNavigation dirty={draft.dirty} discard={draft.clear} />
      <p className="admin-demo-intro__eyebrow">{t('admin.settings.eyebrow')}</p>
      <h1 className="admin-card__title" id="admin-site-settings-title">{t('admin.settings.title')}</h1>
      {siteProfile.home.layout === 'studio' ? <StudioLaunch settings={settings} /> : null}
      <p className="admin-card__description">{t('admin.settings.description')}</p>
      <nav aria-label={t('admin.settings.sectionsLabel')} className="admin-settings-nav">
        <a href="#admin-settings-website">{t('admin.settings.websiteSection')}</a>
        <a href="#admin-settings-quotas">{t('admin.settings.quotasSection')}</a>
        {homePresentation !== 'custom' ? <a href="#admin-settings-home">{t('admin.settings.homeGalleriesSection')}</a> : null}
        <a href="#admin-settings-services">{t('admin.settings.servicesSection')}</a>
        <a href="#admin-settings-contact">{t('admin.settings.contactSection')}</a>
        <a href="#admin-settings-footer">{t('admin.settings.footerSection')}</a>
      </nav>
      <form className="admin-event-form" noValidate onSubmit={submit}>
        <CatalogDraftConflict busy={update.isPending} labels={draft.conflicts.map(path => {
          const language = path.split('.')[1];
          return t(`admin.settings.${conflictLabel(path)}`) + (language ? ' · ' + language.toUpperCase() : '');
        })} resolve={draft.resolve} />
        <fieldset className="admin-settings-section" disabled={update.isPending || draft.conflict} id="admin-settings-website">
          <legend tabIndex={-1}>{t('admin.settings.websiteSection')}</legend>
          <Input label={t('admin.settings.siteName')} maxLength={120} {...text('siteName')} required />
          <p className="admin-card__description">{t('admin.settings.siteDescriptionHint')}</p>
          <LocalizedTextField saveLabel={t('admin.settings.save')}
            enabledLanguages={enabledLanguages}
            label={t('admin.settings.siteDescription')}
            languages={LanguageSchema.options}
            maxLength={300}
            multiline
            onChange={(language, value) => changeCopy('description', language, value)}
            primaryLanguage={primaryLanguage}
            required
            values={Object.fromEntries(LanguageSchema.options.map((language) => [language, siteCopyDraft[language].description]))}
          />
        <label className="admin-settings-services__option">
          <input {...checkbox('constructionNoticeEnabled')} />
          <span>{t('admin.settings.constructionNoticeEnabled')}</span>
        </label>
        <p className="field__hint">{t('admin.settings.constructionNoticeHint')}</p>
        {contactField('notice', 160)}
        <MultiSelect
          hint={t('admin.settings.languagesHint')}
          label={t('admin.settings.languages')}
          onChange={(languages) => {
            change({ enabledLanguages: languages, defaultLanguage: languages.includes(defaultLanguage) ? defaultLanguage : languages[0] ?? 'fr' });
          }}
          options={[
            { label: t('admin.settings.languageFr'), value: 'fr' },
            { label: t('admin.settings.languageEn'), value: 'en' },
          ]}
          values={enabledLanguages}
        />
        <Select hint={t('admin.settings.languageHint')} label={t('admin.settings.language')} name="defaultLanguage" onChange={(event) => change({ defaultLanguage: LanguageSchema.parse(event.target.value) })} value={defaultLanguage}>
          {enabledLanguages.includes('fr') ? <option value="fr">{t('admin.settings.languageFr')}</option> : null}
          {enabledLanguages.includes('en') ? <option value="en">{t('admin.settings.languageEn')}</option> : null}
        </Select>
        <Select value={fields.themeMode} onChange={event => change({ themeMode: ThemeModeSchema.parse(event.target.value) })} hint={t('admin.settings.themeHint')} label={t('admin.settings.themeMode')} name="themeMode">
          <option value="both">{t('admin.settings.themeBoth')}</option>
          <option value="light">{t('admin.settings.themeLight')}</option>
          <option value="dark">{t('admin.settings.themeDark')}</option>
          <option value="system">{t('admin.settings.themeSystem')}</option>
        </Select>
        <fieldset className="admin-public-pages">
          <legend>{t('admin.settings.publicPagesTitle')}</legend>
          <p className="admin-card__description">{t('admin.settings.publicPagesHint')}</p>
          {([
            { name: 'galleryDirectoryEnabled', label: 'galleryDirectoryEnabled', hint: 'galleryDirectoryHint' },
            { name: 'sessionsPageEnabled', label: 'sessionsPageEnabled', hint: 'sessionsPageHint' },
            { name: 'aboutEnabled', label: 'aboutPageEnabled', hint: 'aboutPageHint' },
          ] as const).map((page) => <div className="admin-public-pages__row" key={page.name}>
            <label className="admin-settings-services__option">
              <input aria-describedby={`hint-${page.name}`} {...checkbox(page.name)} />
              <span>{t(`admin.settings.${page.label}`)}</span>
            </label>
            <p className="field__hint" id={`hint-${page.name}`}>{t(`admin.settings.${page.hint}`)}</p>
          </div>)}
        </fieldset>
        <Input
          autoComplete="off"
          hint={t('admin.settings.analyticsHint')}
          label={t('admin.settings.analyticsMeasurementId')}
          {...text('analyticsMeasurementId')}
          pattern="G-[A-Za-z0-9]{6,20}"
          placeholder="G-XXXXXXXXXX"
          type="text"
        />
        </fieldset>
        <fieldset className="admin-settings-section admin-quota-settings" disabled={update.isPending || draft.conflict} id="admin-settings-quotas">
          <legend tabIndex={-1}>{t('admin.settings.quotasTitle')}</legend>
          <p className="admin-card__description">{t('admin.settings.quotasDescription')}</p>
          <dl className="admin-quota-usage">
            <div><dt>{t('admin.settings.storageUsage')}</dt><dd>{t('admin.settings.storageUsageValue', {
              limit: decimalGigabytes(settings.quotas.storageLimitBytes),
              used: storageUsage.amount,
              unit: t(`admin.settings.storageUnits.${storageUsage.unit}`),
            })}</dd></div>
            <div><dt>{t('admin.settings.faceUsage')}</dt><dd>{t('admin.settings.countUsageValue', {
              limit: settings.quotas.faceLimit,
              used: settings.usage.faces,
            })}</dd></div>
          </dl>
          <div className="admin-quota-fields">
            <Input
              hint={t('admin.settings.storageLimitHint', { maximum: decimalGigabytes(settings.quotaCeilings.storageLimitBytes) })}
              label={t('admin.settings.storageLimit')}
              max={decimalGigabytes(settings.quotaCeilings.storageLimitBytes)}
              min="0.1"
              {...text('storageLimitGb')}
              required
              step="0.1"
              type="number"
            />
            <Input
              hint={t('admin.settings.faceLimitHint', { maximum: settings.quotaCeilings.faceLimit })}
              label={t('admin.settings.faceLimit')}
              max={settings.quotaCeilings.faceLimit}
              min="1"
              {...text('faceLimit')}
              required
              step="1"
              type="number"
            />
          </div>
          <p className="field__hint">{t('admin.settings.quotasScope')}</p>
        </fieldset>
        {homePresentation !== 'custom' ? <fieldset className="admin-settings-section" disabled={update.isPending || draft.conflict} id="admin-settings-home">
          <legend tabIndex={-1}>{t('admin.settings.homeGalleriesSection')}</legend>
          {homePresentation === 'slides' ? <HomeSlidesPreview settings={settings} /> : null}
          <HomeHeroEditor sharingOnly={homePresentation === 'slides'} enabledLanguages={enabledLanguages} primaryLanguage={primaryLanguage} readOnly={readOnly} settings={settings} />
          {hasGallerySection ? <>
            <h2 className="admin-settings-section__subheading">{t('admin.settings.homeGalleriesTitle')}</h2>
            <p className="admin-card__description">{t('admin.settings.homeGalleriesHint')}</p>
            <label className="admin-settings-services__option">
              <input {...checkbox('homeGalleriesEnabled')} disabled={!galleryDirectoryEnabled} />
              <span>{t('admin.settings.homeGalleriesEnabled')}</span>
            </label>
            <Input
              disabled={!galleryDirectoryEnabled}
              hint={t('admin.settings.homeGalleriesLimitHint')}
              label={t('admin.settings.homeGalleriesLimit')}
              max="12"
              min="1"
              {...text('homeGalleryLimit')}
              required
              step="1"
              type="number"
            />
          </> : null}
        </fieldset> : null}
        <fieldset className="admin-settings-section" disabled={update.isPending || draft.conflict} id="admin-settings-services">
          <legend tabIndex={-1}>{t('admin.settings.servicesSection')}</legend>
          <p className="admin-card__description">{t('admin.settings.servicesHint')}</p>
          <ServiceCatalogEditor enabledLanguages={enabledLanguages} primaryLanguage={primaryLanguage} readOnly={readOnly} />
        </fieldset>
        <fieldset className="admin-settings-section" disabled={update.isPending || draft.conflict} id="admin-settings-contact">
          <legend tabIndex={-1}>{t('admin.settings.contactSection')}</legend>
          <p className="admin-card__description">{t('admin.settings.contactHint')}</p>
          {contactField('introduction', 400)}
          {contactField('emailAction', 60)}
          <p className="field__hint">{t('admin.settings.contactCopy.hint')}</p>
          <div className="admin-settings-contact-grid">
            <Input label={t('admin.settings.contactEmail')} {...text('contactEmail')} type="email" />
            <Input label={t('admin.settings.contactPhone')} maxLength={60} {...text('contactPhone')} type="tel"
              hint={t(phoneAsText ? 'admin.settings.contactPhoneAsText' : 'admin.settings.contactPhoneHint')} />
            <Input label={t('admin.settings.contactAddress')} maxLength={240} {...text('contactAddress')} />
            <Input hint={t('admin.settings.serviceAreaHint')} label={t('admin.settings.serviceArea')} maxLength={240} {...text('serviceArea')} placeholder={t('admin.settings.serviceAreaPlaceholder')} />
          </div>
          <h2 className="admin-settings-section__subheading">{t('admin.settings.mapTitle')}</h2>
          <p className="admin-card__description">{t('admin.settings.mapHint')}</p>
          <CitySearch onSelect={({ latitude, longitude }) => {
            change({ mapLatitude: String(latitude), mapLongitude: String(longitude) });
          }} />
          <div className="admin-settings-contact-grid">
            <Input label={t('admin.settings.mapLatitude')} max="90" min="-90" {...text('mapLatitude')} step="any" type="number" />
            <Input label={t('admin.settings.mapLongitude')} max="180" min="-180" {...text('mapLongitude')} step="any" type="number" />
            <Input label={t('admin.settings.mapRadius')} max="2000" min="1" {...text('mapRadiusKm')} step="1" type="number" />
          </div>
        </fieldset>
        <fieldset className="admin-settings-section" disabled={update.isPending || draft.conflict} id="admin-settings-footer">
          <legend tabIndex={-1}>{t('admin.settings.footerSection')}</legend>
          <p className="admin-card__description">{t('admin.settings.footerHint')}</p>
          <LocalizedTextField saveLabel={t('admin.settings.save')}
            enabledLanguages={enabledLanguages}
            label={t('admin.settings.footerTagline')}
            languages={LanguageSchema.options}
            maxLength={160}
            onChange={(language, value) => changeCopy('footerTagline', language, value)}
            primaryLanguage={primaryLanguage}
            values={Object.fromEntries(LanguageSchema.options.map((language) => [language, siteCopyDraft[language].footerTagline]))}
          />
        </fieldset>
        {readOnly ? <p className="admin-card__description">{t('admin.settings.readOnly')}</p> : null}
        <div className="admin-settings-save">
          {formError ? <p role="alert">{t('admin.settings.formError')}</p> : null}
          {update.isError && !formError ? <p className="admin-settings-alert" role="alert">{t(update.error.message === 'PUBLIC_GALLERIES_REMAIN' ? 'admin.settings.publicGalleriesRemain' : 'admin.settings.error')}</p> : null}
          {update.data && !draft.dirty ? <p role="status">{t('admin.settings.saved')}</p> : null}
          {draft.dirty && !formError && !update.isError ? <span className="field__hint">{t('admin.settings.draft.title')}</span> : null}
          <Button disabled={readOnly || update.isPending || draft.conflict} type="submit">{t('admin.settings.save')}</Button>
        </div>
      </form>
    </section>
  );
}
