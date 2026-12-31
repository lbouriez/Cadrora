import type { ComponentType } from 'react';

import type { ServiceKey } from '../../shared/schemas/site';

export type MarketingPage = 'home' | 'services' | 'galleries' | 'contact' | 'privacy';
export type NavigationItem = 'home' | 'portfolio' | 'services' | 'galleries' | 'about' | 'contact';
export type HomeSection = 'work' | 'demo' | 'stack' | 'hosting' | 'services' | 'approach' | 'galleries' | 'featuredSites' | 'contact' | 'workflow' | 'faq';

export interface FeaturedSite {
  name: string;
  href: string;
  descriptionKey: string;
  logoUrl?: string;
  previewUrl?: string;
}

export interface SiteAction {
  href: string;
  labelKey: string;
  shortLabelKey: string;
}

/** A site changes content and composition first; replacing a page is an explicit escape hatch. */
export interface SiteDefinition {
  id: string;
  name: string;
  seoOrigin: string | null;
  /** Legacy profiles may still declare this. The manifest owns all share metadata. */
  shareImageUrl?: string;
  seoLocales: Readonly<Record<'fr' | 'en', string>> | null;
  seoPages: Partial<Record<'home' | 'services' | 'portfolio' | 'about' | 'contact' | 'privacy',
    Record<'fr' | 'en', { title: string; description: string }>>> | null;
  description: Readonly<Record<'fr' | 'en', string>>;
  logoUrl: string | null;
  /** Local images used only in custom components or theme CSS. */
  additionalImages?: readonly string[];
  heroImageUrl: string;
  heroAccentImageUrl: string | null;
  mapPreviewUrl: string;
  privateGalleryCoverUrl: string;
  serviceImages: Readonly<Record<ServiceKey, string>>;
  navigation?: readonly NavigationItem[];
  about?: { presentation: 'standard' | 'immersive' | 'split' };
  home: {
    presentation?: 'standard' | 'editorial' | 'session-slides';
    /** Optional editorial composition. Owner-provided text and photos still win. */
    layout?: 'product' | 'studio';
    /** Immersive presentation only; editable session copy still comes from the catalog. */
    immersiveFooter?: 'always' | 'last-slide';
    slideDirection?: 'vertical' | 'horizontal';
    slidePhotoZoom?: boolean;
    sessionIntroduction?: boolean;
    primaryAction: SiteAction;
    secondaryAction: SiteAction;
    sections: readonly HomeSection[];
    showProof: boolean;
    featuredSites?: readonly FeaturedSite[];
  };
  demo: {
    adminPassword: string;
    adminUsername: string;
    privateGalleryPassword: string;
    privateGallerySlug: string;
    publicGallerySlug: string;
  } | null;
  /** FR and EN overrides of the shared visitor resources; keys must match in both languages. */
  copy: { en: Record<string, unknown>; fr: Record<string, unknown> };
  /** Marketing-page overrides retain the shared shell, security, and gallery/admin routes. */
  pages?: Partial<Record<MarketingPage, ComponentType>>;
}
