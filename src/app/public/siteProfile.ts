import type { i18n } from 'i18next';
import type { HomeHeroCopy } from '../../shared/schemas/site';
import { activeSite } from '../site/activeSite';

function optionalValue(value: string | undefined): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

/**
 * Public, build-time-only content for the photographer website.
 * These values are deliberately separate from Worker secrets and may be
 * changed through Cloudflare Pages/Workers build variables.
 */
export const siteProfile = {
  id: activeSite.id,
  siteName: optionalValue(import.meta.env.VITE_APP_NAME) ?? activeSite.name,
  seoOrigin: __CADRORA_BUILD_METADATA__?.origin ?? activeSite.seoOrigin,
  shareImageUrl: activeSite.shareImageUrl,
  seoLocales: activeSite.seoLocales ?? __CADRORA_BUILD_METADATA__?.locales,
  generatedSeo: activeSite.seoPages === null,
  seoPages: activeSite.seoPages ?? __CADRORA_BUILD_METADATA__?.pages,
  siteDescription: activeSite.description,
  photographerName: optionalValue(import.meta.env.VITE_PHOTOGRAPHER_NAME),
  logoUrl: activeSite.logoUrl,
  heroImageUrl: activeSite.heroImageUrl,
  heroAccentImageUrl: activeSite.heroAccentImageUrl,
  mapPreviewUrl: activeSite.mapPreviewUrl,
  privateGalleryCoverUrl: activeSite.privateGalleryCoverUrl,
  serviceImages: activeSite.serviceImages,
  navigation: activeSite.navigation,
  home: activeSite.home,
  about: activeSite.about,
  pages: activeSite.pages,
  contact: {
    phone: optionalValue(import.meta.env.VITE_CONTACT_PHONE),
    email: optionalValue(import.meta.env.VITE_CONTACT_EMAIL),
    address: optionalValue(import.meta.env.VITE_CONTACT_ADDRESS),
    serviceArea: optionalValue(import.meta.env.VITE_SERVICE_AREA),
  },
  mapsEmbedKey: optionalValue(import.meta.env.VITE_GOOGLE_MAPS_EMBED_KEY),
  demo: {
    enabled: __CADRORA_SHOWCASE_DEMO__ && activeSite.demo !== null,
    adminPassword: activeSite.demo?.adminPassword ?? '',
    adminUsername: activeSite.demo?.adminUsername ?? '',
    privateGalleryPassword: activeSite.demo?.privateGalleryPassword ?? '',
    privateGallerySlug: activeSite.demo?.privateGallerySlug ?? '',
    publicGallerySlug: activeSite.demo?.publicGallerySlug ?? '',
  },
} as const;

/** The editor persists the profile defaults along with the title. Only the
 * unchanged primary action is a shortcut. Custom #demo actions target the section. */
export function isDefaultDemoButton(button: HomeHeroCopy['buttons'][number], index: number, translations: i18n) {
  const { primaryAction, layout } = siteProfile.home;
  return layout === 'product' && primaryAction.href === '#demo' && button.href === '#demo'
    && index === 0 && button.variant === 'primary'
    && button.labels.fr === translations.getFixedT('fr')(primaryAction.labelKey)
    && button.labels.en === translations.getFixedT('en')(primaryAction.labelKey);
}
