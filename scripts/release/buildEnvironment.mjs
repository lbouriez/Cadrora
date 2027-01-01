// Explicit inputs to the frontend build and model downloader. Only the
// publication step receives the Cloudflare token and Worker secrets.
export function buildEnvironment(source, overrides = {}) {
  const allowed = /^(?:path|home|userprofile|appdata|localappdata|systemroot|comspec|pathext|temp|tmp|tmpdir|lang|lc_all|term|ci|no_color|node_extra_ca_certs)$/iu;
  const values = Object.entries(source).filter(([key]) => allowed.test(key)
    || /^(?:VITE_[A-Z0-9_]+|CADRORA_SITE|CADRORA_HOSTNAME|CADRORA_SEED_DEMO|WORKERS_CI|WORKERS_CI_BRANCH|WORKERS_CI_COMMIT_SHA)$/u.test(key));
  return { ...Object.fromEntries(values), WRANGLER_SEND_METRICS: 'false', ...overrides };
}
