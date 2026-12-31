import { CURRENT_FORMAT, FORMAT_HEADER } from '../shared/responseFormat';

/** Opt in to the response shape understood by this bundle. */
export function apiFetch(url: string, options?: RequestInit) {
  const headers = new Headers(options?.headers);
  headers.set(FORMAT_HEADER, CURRENT_FORMAT);
  return fetch(url, { ...options, headers });
}
