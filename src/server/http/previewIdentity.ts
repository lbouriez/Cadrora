interface Identity {
  site_name: unknown;
  default_language: unknown;
  updated_at?: unknown;
}

/**
 * A raw, local Worker may only have migration 002's placeholder. Reflect the
 * compiled profile until local setup runs. Never write from a request or infer
 * a published site's identity, even if the owner kept the migration defaults.
 */
export function previewIdentity<T extends Identity | null>(row: T, env: CloudflareBindings): T {
  if (env.CADRORA_LOCAL_PREVIEW !== 'true' || row?.site_name !== 'Cadrora'
    || row.default_language !== 'fr' || row.updated_at !== '2026-09-20T00:00:00.000Z') return row;
  return { ...row, site_name: env.SITE_NAME, default_language: env.SITE_DEFAULT_LANG };
}
