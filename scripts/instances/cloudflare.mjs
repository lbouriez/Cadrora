// No redirects, raw provider errors, response bodies, tokens or request metadata
// in setup logs. A timeout after a write requires inspection, never a blind retry.
export async function cloudflareJson({ token, fetcher = fetch }, path, label, options = {}) {
  if (!token) throw new Error('CLOUDFLARE_API_TOKEN is required.');
  const url = new URL('https://api.cloudflare.com/client/v4/' + path);
  let response;
  try {
    response = await fetcher(url, {
      method: options.method ?? 'GET',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error(label + ' could not be verified. Inspect Cloudflare before retrying.');
  }
  if (!response.ok) {
    throw new Error(label + ' failed (HTTP ' + response.status + '). Verify the target and token permissions.');
  }
  const body = await response.json().catch(() => null);
  // Some Workers reads serialize an empty errors slice as null.
  // Keep writes and DNS checks strict. The caller still validates the result.
  const emptyWorkersErrors = body?.errors === null && (options.method ?? 'GET') === 'GET'
    && /^(accounts|zones)\/[^/]+\/workers\//u.test(path);
  if (body?.success !== true || !Object.hasOwn(body, 'result')
    || (body.errors !== undefined && !emptyWorkersErrors && (!Array.isArray(body.errors) || body.errors.length !== 0))) {
    const reason = body?.success !== true ? 'success flag' : !Object.hasOwn(body, 'result') ? 'missing result' : 'error list';
    throw new Error(label + ' returned an invalid response (' + reason + ').');
  }
  return body;
}

const emptyCursor = (value) => value === undefined || value === null || value === '';
const object = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Cloudflare has both cursor and page based list endpoints. Treat missing
// pagination (single-page APIs) separately from partial or malformed metadata.
export function requireCompleteList(result, info, label) {
  if (!Array.isArray(result) || (info !== undefined && (!object(info)
    || (info.total_pages !== undefined && info.total_pages !== 1 && !(info.total_pages === 0 && !result.length))
    || (info.count !== undefined && info.count !== result.length)
    || (info.page !== undefined && info.page !== 1 && !(info.page === 0 && !result.length))
    || (info.per_page !== undefined && (!Number.isSafeInteger(info.per_page) || info.per_page < result.length))
    || (info.total_count !== undefined && info.total_count !== result.length)
    || (info.is_truncated !== undefined && info.is_truncated !== false)
    || !emptyCursor(info.cursor)
    || (info.cursors !== undefined && (!object(info.cursors) || !emptyCursor(info.cursors.after)
      || !emptyCursor(info.cursors.before)))))) {
    throw new Error(label + ' returned an invalid response or an incomplete list.');
  }
  return result;
}

export async function completeList(auth, path, label) {
  const { result, result_info: info } = await cloudflareJson(auth, path, label);
  return requireCompleteList(result, info, label);
}
