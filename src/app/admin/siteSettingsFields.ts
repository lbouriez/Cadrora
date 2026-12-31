import type { AdminSiteSettings, ContactCopy, Language, SiteCopy } from '../../shared/schemas';
import { LanguageSchema, UpdateSiteSettingsSchema } from '../../shared/schemas';
import { i18n } from '../i18n';
import { homeHasGalleries, siteProfile } from '../public/siteProfile';

const BYTES_PER_GB = 1_000_000_000;

export function decimalGigabytes(bytes: number): number {
  return Math.round((bytes / BYTES_PER_GB) * 10) / 10;
}

type SiteCopyDraft = Record<Language, Required<SiteCopy['fr']>>;

/** Only editable settings belong to this draft. Usage, catalog, photos and publication stay live. */
export function siteSettingsFields(settings: AdminSiteSettings) {
  const siteCopy = Object.fromEntries(LanguageSchema.options.map(language => [language, {
    description: settings.siteCopy ? settings.siteCopy[language].description ?? '' : siteProfile.siteDescription[language],
    footerTagline: settings.siteCopy ? settings.siteCopy[language].footerTagline ?? '' : i18n.getFixedT(language)('gallery.footerTagline'),
  }])) as SiteCopyDraft;
  const contactCopy: ContactCopy = settings.contactCopy ?? {
    fr: { notice: '', introduction: '', emailAction: '' },
    en: { notice: '', introduction: '', emailAction: '' },
  };
  return {
    siteName: settings.siteName, siteCopy, contactCopy,
    contactEmail: settings.contactEmail ?? siteProfile.contact.email ?? '',
    contactPhone: settings.contactPhone ?? siteProfile.contact.phone ?? '',
    contactAddress: settings.contactAddress ?? siteProfile.contact.address ?? '',
    serviceArea: settings.serviceArea ?? siteProfile.contact.serviceArea ?? '',
    mapLatitude: String(settings.map.centerLatitude ?? ''),
    mapLongitude: String(settings.map.centerLongitude ?? ''),
    mapRadiusKm: String(settings.map.radiusKm ?? ''),
    defaultLanguage: settings.defaultLanguage, enabledLanguages: settings.enabledLanguages,
    themeMode: settings.themeMode, constructionNoticeEnabled: settings.constructionNoticeEnabled,
    galleryDirectoryEnabled: settings.galleryDirectoryEnabled,
    sessionsPageEnabled: settings.sessionsPageEnabled, aboutEnabled: settings.aboutEnabled,
    homeGalleriesEnabled: settings.homeGalleries.enabled, homeGalleryLimit: String(settings.homeGalleries.limit),
    analyticsMeasurementId: settings.analyticsMeasurementId ?? '',
    faceLimit: String(settings.quotas.faceLimit), storageLimitGb: String(decimalGigabytes(settings.quotas.storageLimitBytes)),
  };
}

export type SiteSettingsFields = ReturnType<typeof siteSettingsFields>;

export function siteSettingsInput(settings: AdminSiteSettings, fields: SiteSettingsFields) {
  const base = siteSettingsFields(settings);
  const siteCopy = Object.fromEntries(LanguageSchema.options.map(language => {
    const description = fields.siteCopy[language].description?.trim();
    return [language, {
      ...(description ? { description } : {}),
      footerTagline: fields.siteCopy[language].footerTagline?.trim(),
    }];
  }));
  const coordinate = (value: string) => value.trim() ? Number(value) : null;
  return UpdateSiteSettingsSchema.safeParse({
    expectedUpdatedAt: settings.updatedAt,
    siteName: fields.siteName.trim(), siteCopy,
    ...(JSON.stringify(fields.contactCopy) !== JSON.stringify(base.contactCopy) ? { contactCopy: fields.contactCopy } : {}),
    contactEmail: fields.contactEmail.trim(), contactPhone: fields.contactPhone.trim(),
    contactAddress: fields.contactAddress.trim(), serviceArea: fields.serviceArea.trim(),
    map: { centerLatitude: coordinate(fields.mapLatitude), centerLongitude: coordinate(fields.mapLongitude),
      radiusKm: coordinate(fields.mapRadiusKm) },
    defaultLanguage: fields.defaultLanguage, enabledLanguages: fields.enabledLanguages,
    enabledServices: settings.enabledServices,
    themeMode: fields.themeMode, constructionNoticeEnabled: fields.constructionNoticeEnabled,
    galleryDirectoryEnabled: fields.galleryDirectoryEnabled,
    sessionsPageEnabled: fields.sessionsPageEnabled, aboutEnabled: fields.aboutEnabled,
    homeGalleries: homeHasGalleries && fields.galleryDirectoryEnabled
      ? { enabled: fields.homeGalleriesEnabled, limit: Number(fields.homeGalleryLimit) } : settings.homeGalleries,
    analyticsMeasurementId: fields.analyticsMeasurementId.trim().toUpperCase() || null,
    quotas: {
      faceLimit: Number(fields.faceLimit),
      storageLimitBytes: fields.storageLimitGb === base.storageLimitGb
        ? settings.quotas.storageLimitBytes : Math.round(Number(fields.storageLimitGb) * BYTES_PER_GB),
    },
  });
}
