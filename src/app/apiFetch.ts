import { CURRENT_FORMAT, FORMAT_HEADER, TARIFF_IDS_HEADER } from '../shared/responseFormat';

/** Opt in to the response shape understood by this bundle. */
export function apiFetch(url: string, options?: RequestInit) {
  const headers = new Headers(options?.headers);
  headers.set(FORMAT_HEADER, CURRENT_FORMAT);
  if (/^\/api\/v1\/(?:admin\/)?services(?:\/|$)/u.test(url)) headers.set(TARIFF_IDS_HEADER, '1');
  return fetch(url, { ...options, headers });
}
