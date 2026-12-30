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
  if (body?.success !== true || !Object.hasOwn(body, 'result') || (body.errors?.length ?? 0) > 0) {
    throw new Error(label + ' returned an invalid response.');
  }
  return body;
}

export async function completeList(auth, path, label) {
  const { result, result_info: info } = await cloudflareJson(auth, path, label);
  if (!Array.isArray(result) || (info !== undefined && (!info || typeof info !== 'object'
    || (info.total_pages !== undefined && ![0, 1].includes(info.total_pages))
    || (info.count !== undefined && info.count !== result.length)
    || (info.page !== undefined && ![0, 1].includes(info.page))
    || (info.total_count !== undefined && info.total_count > result.length && info.total_pages === undefined)
    || info.cursor || info.cursors?.after))) {
    throw new Error(label + ' returned an invalid response or an incomplete list.');
  }
  return result;
}
