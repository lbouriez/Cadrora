import { setTimeout as delay } from 'node:timers/promises';
import { cloudflareJson, requireCompleteList } from '../instances/cloudflare.mjs';
import { runWrangler } from '../release/target.mjs';
import { parkPhotoId, parkPrefix, parkVariants } from './parks.mjs';

// Workers Builds normally supplies both values. An interactive release can
// use the same single account and OAuth session as the preceding D1 command.
export function parkCredentials(environment, configArgs, run = runWrangler) {
  let accountId = (environment.CLOUDFLARE_ACCOUNT_ID ?? environment.CF_ACCOUNT_ID)?.trim();
  if (!accountId) {
    const who = run(['whoami', '--json', ...configArgs], environment);
    if (who?.loggedIn && who.accounts?.length === 1) accountId = who.accounts[0].id;
  }
  if (!/^[a-f0-9]{32}$/u.test(accountId)) throw new Error('Set CLOUDFLARE_ACCOUNT_ID for the selected showcase account.');
  // runWrangler uses piped, never inherited, stdio for JSON responses.
  const token = (environment.CLOUDFLARE_API_TOKEN ?? environment.CF_API_TOKEN)?.trim()
    || run(['auth', 'token', '--json', ...configArgs], environment)?.token;
  if (!token) throw new Error('A scoped Cloudflare token is required for the showcase bucket.');
  return { accountId, token };
}

async function inventory(auth, endpoint, keys) {
  const present = new Map();
  // Prefix partitions keep each response small even on providers with a lower
  // default page size. Never mistake a truncated response for missing files.
  async function visit(prefix) {
    const { result, result_info: info } = await cloudflareJson(auth,
      endpoint + '?prefix=' + encodeURIComponent(prefix) + '&limit=1000', 'Parks inventory');
    if ((info?.is_truncated === true || info?.cursor || info?.cursors?.after) && prefix.length < parkPrefix.length + 3) {
      for (const sub of new Set(keys.filter(key => key.startsWith(prefix)).map(key => key.slice(0, prefix.length + 1)))) {
        await visit(sub);
      }
      return;
    }
    for (const item of requireCompleteList(result, info, 'Parks inventory')) {
      if (!item?.key?.startsWith(prefix) || present.has(item.key) || !Number.isSafeInteger(item.size)) {
        throw new Error('Unexpected parks inventory. Verify the target bucket.');
      }
      present.set(item.key, item.size);
    }
  }
  for (const prefix of new Set(keys.map(key => key.slice(0, parkPrefix.length + 1)))) await visit(prefix);
  return present;
}

export async function uploadParkObject(auth, endpoint, file, pause = delay) {
  const url = 'https://api.cloudflare.com/client/v4/' + endpoint + '/' + file.key;
  for (let attempt = 0; attempt < 5; attempt++) {
    const response = await (auth.fetcher ?? fetch)(url, {
      method: 'PUT', redirect: 'error', body: file.data,
      headers: { Authorization: 'Bearer ' + auth.token, 'Content-Type': 'image/webp' },
      signal: AbortSignal.timeout(45_000),
    }).catch(() => null);
    await response?.body?.cancel().catch(() => undefined);
    if (response?.ok) return;
    const status = response?.status;
    if (attempt === 4 || (status && status < 500 && status !== 408 && status !== 429)) {
      throw new Error('Park upload failed (' + (status ?? 'network') + '). Re-run to resume missing objects.');
    }
    const retry = Number(response?.headers.get('retry-after'));
    await pause(Math.max(1000 * 2 ** attempt, Number.isFinite(retry) ? Math.min(retry, 300) * 1000 : 0));
  }
}

export async function synchronizeParks(auth, bucket, catalog, variants, pause = delay) {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u.test(bucket)) throw new Error('Invalid showcase bucket.');
  const endpoint = 'accounts/' + auth.accountId + '/r2/buckets/' + bucket + '/objects';
  const records = new Map(variants.map(v => [v.key, v]));
  const entries = new Map(catalog.flatMap(item => ['thumb', 'small', 'medium'].map(variant =>
    ['events/demo-parks/photos/' + parkPhotoId(item) + '/1/' + variant + '.webp', item])));
  if (!entries.size || entries.size !== variants.length || ![...entries.keys()].every(key => records.has(key))) {
    throw new Error('The parks catalog differs from the installed gallery. Check the current revision.');
  }
  const keys = [...entries.keys()];
  const check = async () => {
    const present = await inventory(auth, endpoint, keys);
    const pending = [];
    for (const [key, item] of entries) {
      if (!present.has(key)) pending.push([records.get(key), item]);
      else if (present.get(key) !== records.get(key).size) throw new Error('A park object changed. Inspect before continuing.');
    }
    return pending;
  };
  const pending = await check();
  process.stdout.write('Parks gallery: ' + (keys.length - pending.length) + '/' + keys.length + ' objects already present.\n');
  if (!pending.length) return;

  // Keep the shared API below 1,200 requests per five minutes and avoid
  // launching a separate Wrangler process for every variant.
  const inFlight = new Set();
  let failure;
  let done = 0;
  for (const [record, item] of pending) {
    if (inFlight.size >= 4) await Promise.race(inFlight);
    if (failure) break;
    const task = (async () => {
      const file = record.data ? record : (await parkVariants(item)).find(v => v.key === record.key);
      if (!file || file.size !== record.size || file.sha256 !== record.sha256) {
        throw new Error('Missing object cannot be reproduced at the recorded parks revision.');
      }
      await uploadParkObject(auth, endpoint, file, pause);
      done++;
      if (done % 100 === 0) process.stdout.write('Uploaded ' + done + '/' + pending.length + ' park variants.\n');
    })().catch(error => { failure = error; }).finally(() => inFlight.delete(task));
    inFlight.add(task);
    await pause(300);
  }
  await Promise.all(inFlight);
  if (failure) throw failure;
  if ((await check()).length) throw new Error('Incomplete parks gallery. D1 publication stopped.');
}
