import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { cloudflareJson, completeList, requireCompleteList } from './cloudflare.mjs';
import { assertManifestTarget, instanceResourceNames } from './instanceConfig.mjs';

const validId = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]+$/u.test(value);
const validDate = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const account = (auth) => 'accounts/' + auth.accountId + '/';

function unique(items, name, field = 'name') {
  if (!items.every((item) => typeof item?.[field] === 'string' && item[field].length)) {
    throw new Error('Invalid inventory while checking ' + name + '.');
  }
  const found = items.filter((item) => item[field] === name);
  if (found.length > 1) throw new Error('Ambiguous resource ' + name + '.');
  return found[0];
}

export async function privateBucket(auth, name) {
  const prefix = account(auth) + 'r2/buckets/' + encodeURIComponent(name) + '/domains/';
  const { result: managed } = await cloudflareJson(auth, prefix + 'managed', 'R2 managed domain');
  const custom = await cloudflareJson(auth, prefix + 'custom', 'R2 custom domains');
  if (!validId(managed?.bucketId) || managed.enabled !== false
    || requireCompleteList(custom.result?.domains, custom.result_info, 'R2 custom domains').length) {
    throw new Error('R2 bucket ' + name + ' must be private, without r2.dev access or custom domains.');
  }
  return managed.bucketId;
}

async function partitionIndexed(auth, name) {
  const { result, result_info: info } = await cloudflareJson(auth,
    account(auth) + 'vectorize/v2/indexes/' + name + '/metadata_index/list', 'Vectorize metadata');
  // The metadata endpoint returns a single object containing the field list.
  const size = Array.isArray(result?.metadataIndexes) ? result.metadataIndexes.length : 'missing';
  const counts = ['page', 'per_page', 'count', 'total_count', 'total_pages']
    .map(key => Number.isSafeInteger(info?.[key]) ? info[key] : '-').join('/');
  const fields = requireCompleteList(result?.metadataIndexes, info ?? undefined,
    'Vectorize metadata (fields=' + size + ', page/size/count/total/pages=' + counts + ')');
  const field = unique(fields, 'partition_id', 'propertyName');
  if (field) {
    const types = ['indexType', 'type', 'index_type'].filter(key => Object.hasOwn(field, key));
    if (!types.length || types.some(key => typeof field[key] !== 'string' || field[key].toLowerCase() !== 'string')) {
      throw new Error('Vectorize partition_id must have type string. Type fields: ' + (types.join(', ') || 'none'));
    }
  }
  return Boolean(field);
}

export async function verifyIndex(auth, index) {
  if (index?.config?.dimensions !== 128 || index.config.metric !== 'cosine' || !validDate(index.created_on)
    || !(await partitionIndexed(auth, index.name))) {
    throw new Error('Incompatible Vectorize index. Expected 128 cosine dimensions and partition_id of type string.');
  }
  return index.created_on;
}

function verifyWorker(bindings, resources, host) {
  const binding = (name) => unique(bindings, name);
  const database = binding('DB');
  const media = binding('MEDIA_BUCKET');
  const models = binding('MODELS_BUCKET');
  const index = binding('FACE_INDEX');
  const proof = binding('CADRORA_RESOURCE_ID');
  const profile = binding('CADRORA_SITE_ID');
  const origin = binding('SITE_ORIGIN');
  if (database?.type !== 'd1' || (database.database_id ?? database.id) !== resources.databaseId
    || media?.type !== 'r2_bucket' || media.bucket_name !== resources.names.mediaBucket
    || (resources.faces && (models?.type !== 'r2_bucket' || models.bucket_name !== resources.names.modelsBucket
      || index?.type !== 'vectorize' || index.index_name !== resources.names.faceIndex))
    || (!resources.faces && (models || index))
    || origin?.type !== 'plain_text' || (origin.text !== 'https://' + host.hostname && !(origin.text === '' && !proof))
    || binding('DEMO_SHOWCASE_ENABLED')?.text !== 'false' || binding('ADMIN_AUTH_MODE')?.text !== 'password') {
    throw new Error('Worker bindings do not match this instance. No resource will be adopted.');
  }
  // Older releases had no fingerprint. Only a previously attached Cadrora
  // Worker with the complete set of original bindings can transition once.
  if (proof ? proof.type !== 'plain_text' || proof.text !== resources.resourceId || !profile
    : !host.domainId || !resources.faces || profile || binding('CADRORA_MODEL_SET')) {
    throw new Error('Worker ownership or resource identity could not be verified.');
  }
}

function identify(auth, target, names, ids, faces) {
  const identity = { accountId: auth.accountId, hostname: target.hostname, instance: target.instance,
    databaseId: ids.databaseId, mediaBucketId: ids.mediaBucketId,
    ...(faces ? { modelsBucketId: ids.modelsBucketId, indexCreated: ids.indexCreated } : {}) };
  const resourceId = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  return { ...identity, names, faces, resourceId };
}

// Discover all resources before accepting even one. Matching names alone
// never authorize a migration, model upload or Worker replacement.
export async function inspectResources(auth, host, target, options = {}) {
  const names = instanceResourceNames(target.instance);
  const { manifest, hasCredentials = true, expected, faceSearch } = options;
  assertManifestTarget(manifest, target, options.pendingIdentity);
  if (host.hostname !== target.hostname || host.worker !== names.worker) throw new Error('Unexpected Worker target.');
  if (faceSearch !== undefined && !['true', 'false'].includes(faceSearch)) throw new Error('CADRORA_FACE_SEARCH must be true or false.');
  const prefix = account(auth);
  const r2 = await cloudflareJson(auth, prefix + 'r2/buckets', 'R2 inventory');
  const buckets = requireCompleteList(r2.result?.buckets, r2.result_info, 'R2 inventory');
  const scripts = await completeList(auth, prefix + 'workers/scripts', 'Worker inventory');
  const worker = unique(scripts, names.worker, 'id');
  if (worker && !hasCredentials) throw new Error('This Worker already exists but its local credentials are missing. Restore the original credentials.');
  if (!worker && host.domainId) throw new Error('The bound Worker could not be verified.');
  const bindings = worker ? (await cloudflareJson(auth, prefix + 'workers/scripts/' + names.worker + '/settings', 'Worker settings')).result?.bindings : [];
  if (!Array.isArray(bindings)) throw new Error('Invalid Worker settings.');
  const profile = unique(bindings, 'CADRORA_SITE_ID');
  if (profile && (profile.type !== 'plain_text' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(profile.text)
    || (target.profile && profile.text !== target.profile))) throw new Error('Worker profile does not match this installation.');
  const enabled = Boolean(unique(bindings, 'FACE_INDEX') || unique(bindings, 'MODELS_BUCKET'));
  const faces = faceSearch === undefined ? (worker ? enabled : manifest?.faces ?? false) : faceSearch === 'true';
  if (typeof faces !== 'boolean' || (worker && faces !== enabled)) {
    throw new Error('Changing an existing biometric deployment requires a separate reviewed migration.');
  }
  const db = unique(await completeList(auth, prefix + 'd1/database?name=' + names.database, 'D1 inventory'), names.database);
  const media = unique(buckets, names.mediaBucket);
  const models = faces && unique(buckets, names.modelsBucket);
  const index = faces && unique(await completeList(auth, prefix + 'vectorize/v2/indexes', 'Vectorize inventory'), names.faceIndex);
  if (!worker && !db && !media && !models && !index && !expected && !manifest) return { names, faces, fresh: true };
  if (!validId(db?.uuid) || !media || (faces && (!models || !index))) {
    throw new Error('Missing or conflicting instance resources. Resolve the incomplete installation before continuing.');
  }
  const ids = { databaseId: db.uuid, mediaBucketId: await privateBucket(auth, media.name) };
  if (faces) {
    ids.modelsBucketId = await privateBucket(auth, models.name);
    ids.indexCreated = await verifyIndex(auth, index);
  }
  const resources = identify(auth, target, names, ids, faces);
  if (worker) verifyWorker(bindings, resources, host);
  if ((!worker && !expected && (!manifest?.resourceId || manifest.pending !== true || !hasCredentials))
    || (manifest && (manifest.databaseId !== resources.databaseId
      || (manifest.resourceId !== undefined && manifest.resourceId !== resources.resourceId)))
    || (expected && (expected.zoneId !== host.zoneId || expected.domainId !== host.domainId
      || expected.resourceId !== resources.resourceId || expected.workerExists !== Boolean(worker)
      || expected.workerModified !== worker?.modified_on))) {
    throw new Error('Resource ownership changed or is unknown. Matching names are insufficient.');
  }
  return { ...resources, zoneId: host.zoneId, domainId: host.domainId, fresh: false, workerExists: Boolean(worker), workerModified: worker?.modified_on,
    modelSignature: unique(bindings, 'CADRORA_MODEL_SET')?.text };
}

export async function provisionResources(auth, host, target, plan, location) {
  if (!plan.fresh) return plan;
  const { names, faces } = plan;
  const post = async (path, body) => (await cloudflareJson(auth, account(auth) + path, 'Create ' + path, { method: 'POST', body })).result;
  const database = await post('d1/database', { name: names.database, ...(location ? { primary_location_hint: location } : {}) });
  if (database?.name !== names.database || !validId(database.uuid)) throw new Error('Invalid created D1 identity.');
  const createBucket = async (name) => {
    const bucket = await post('r2/buckets', { name });
    if (bucket?.name !== name) throw new Error('Invalid created R2 identity.');
    return privateBucket(auth, name);
  };
  const ids = { databaseId: database.uuid, mediaBucketId: await createBucket(names.mediaBucket) };
  if (faces) {
    ids.modelsBucketId = await createBucket(names.modelsBucket);
    const index = await post('vectorize/v2/indexes', { name: names.faceIndex, config: { dimensions: 128, metric: 'cosine' },
      description: 'Cadrora ' + names.worker + ' gallery-scoped face index' });
    if (index?.name !== names.faceIndex || !validDate(index.created_on)) throw new Error('Invalid created Vectorize identity.');
    ids.indexCreated = index.created_on;
    await post('vectorize/v2/indexes/' + index.name + '/metadata_index/create', { propertyName: 'partition_id', indexType: 'string' });
    // Vectorize metadata mutations are asynchronous. Poll reads only.
    for (let count = 0; count < 12 && !(await partitionIndexed(auth, index.name)); count++) await wait(2500);
  }
  const expected = { ...identify(auth, target, names, ids, faces), zoneId: host.zoneId, domainId: host.domainId, workerExists: false };
  return inspectResources(auth, host, target, { expected, faceSearch: String(faces) });
}
