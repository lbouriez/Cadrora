export interface SiteManifest {
  id: string;
  heroImageUrl: string;
  name: string;
  document: { description: string; themeColor: string; icon?: string | null; fonts?: readonly string[] };
  defaultLanguage?: 'fr' | 'en';
  allowShowcase?: boolean;
  showFooterVersion?: boolean;
  startupPresentation?: 'media';
  homeImagePreload?: 'full-width';
  deployment?: { instance: string; hostname: string; initialSettingsSql?: string };
}

export function assertProfileName(name: unknown): asserts name is string;
export function loadSiteProfile(siteId: string, workspace?: string): SiteManifest;
export function listSiteProfiles(workspace?: string): SiteManifest[];

export function buildMetadata(profile: SiteManifest, hostname?: string): {
  origin: string | null;
  pages: Record<string, Record<'en' | 'fr', { title: string; description: string }>>;
  shareImage: string;
  locales: Record<'en' | 'fr', string>;
};
