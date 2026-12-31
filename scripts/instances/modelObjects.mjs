import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { completeList } from './cloudflare.mjs';

const { models } = JSON.parse(readFileSync(new URL('../models/manifest.json', import.meta.url), 'utf8'));
const sha = (value) => createHash('sha256').update(value).digest('hex');
const prefix = (auth, bucket) => 'accounts/' + auth.accountId + '/r2/buckets/' + bucket + '/objects';

async function inventory(auth, bucket) {
  const objects = await completeList(auth, prefix(auth, bucket) + '?prefix=models%2Fv1%2F', 'Model inventory');
  const missing = [];
  const identity = models.map((model) => {
    const entries = objects.filter((object) => object?.key === model.storageKey);
    if (!entries.length) { missing.push(model); return null; }
    const [object] = entries;
    if (entries.length !== 1 || object.size !== model.byteSize || !object.etag || !object.last_modified) {
      throw new Error('Unexpected model object. Inspect the immutable R2 keys before publishing.');
    }
    return [model.storageKey, model.sha256, object.etag, object.last_modified, object.size];
  });
  return { missing, signature: sha(JSON.stringify(identity)) };
}

// Existing verified model versions require only a metadata read. On first use
// and after an ETag/time change, verify the bytes from private R2 against the
// repository's pinned SHA-256 before committing any database migration.
async function verifyObjects(auth, bucket, expected) {
  for (const model of models) {
    const url = 'https://api.cloudflare.com/client/v4/' + prefix(auth, bucket) + '/' + model.storageKey;
    const response = await (auth.fetcher ?? fetch)(url, {
      headers: { Authorization: 'Bearer ' + auth.token }, redirect: 'error', signal: AbortSignal.timeout(90_000),
    }).catch(() => null);
    if (!response?.ok || Number(response.headers.get('content-length')) > model.byteSize) throw new Error('Model verification failed.');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== model.byteSize || sha(bytes) !== model.sha256) throw new Error('Stored model checksum mismatch.');
  }
  if ((await inventory(auth, bucket)).signature !== expected) throw new Error('Model objects changed during verification.');
}

export async function prepareModels(auth, plan, download) {
  if (!plan.faces) return [];
  const missing = plan.fresh ? models : (await inventory(auth, plan.names.modelsBucket)).missing;
  if (missing.length) await download();
  return missing;
}

export async function syncModels(auth, resources, prepared, upload) {
  if (!resources.faces) return;
  const bucket = resources.names.modelsBucket;
  const before = await inventory(auth, bucket);
  for (const model of before.missing) {
    if (!prepared.includes(model)) throw new Error('Model object disappeared after preparation.');
    await upload(bucket, model.storageKey, model.storageKey.split('/').at(-1));
  }
  const after = before.missing.length ? await inventory(auth, bucket) : before;
  if (after.missing.length) throw new Error('Incomplete model upload.');
  if (after.signature !== resources.modelSignature) await verifyObjects(auth, bucket, after.signature);
  return after.signature;
}
