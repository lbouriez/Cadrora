/** Shared by the Worker and the post-build Cloudflare static asset rules. */
export const immutableAssetPolicy = 'public, max-age=31536000, immutable';

export function isHashedAsset(path: string): boolean {
  return /^\/assets\/[A-Za-z0-9._-]+-[A-Za-z0-9_-]{8,}\.(?:js|css|wasm|woff2?|svg|png|jpe?g|webp|avif)$/u.test(path);
}
