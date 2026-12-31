import { SiteSettingsSchema } from '../../shared/schemas/site';
import { optionalRead } from './optionalRead';
import { previewIdentity } from './previewIdentity';

/** Only the public name and locale may reach anonymous metadata and error documents. */
export async function publicIdentity(env: CloudflareBindings) {
  const row = previewIdentity(await optionalRead(() => env.DB.prepare('SELECT site_name, default_language, updated_at FROM site_settings WHERE id = 1')
    .first<{ site_name: unknown; default_language: unknown; updated_at: unknown }>()), env);
  return publicIdentityFromRow(row, env);
}

export function publicIdentityFromRow(row: { site_name: unknown; default_language: unknown } | null, env: CloudflareBindings) {
  const name = SiteSettingsSchema.shape.siteName.safeParse(row?.site_name);
  const locale = SiteSettingsSchema.shape.defaultLanguage.safeParse(row?.default_language);
  const language = locale.success ? locale.data : env.SITE_DEFAULT_LANG === 'en' ? 'en' : 'fr';
  return { siteName: name.success ? name.data : null, language };
}
