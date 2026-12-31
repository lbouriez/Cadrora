import { FACE_MODEL_MANIFEST } from '../../shared/faceModelManifest';
import { FACE_VECTOR_DIMENSIONS } from './faceVectorSearch';

const models = FACE_MODEL_MANIFEST.models.map(({ url, byteSize }) => ({ key: url.slice(1), byteSize }));
export const MODEL_KEYS = new Map(models.map(({ key }) => [key.slice('models/'.length), key]));

export function faceSearchConfigured(bindings: CloudflareBindings): boolean {
  return Boolean(bindings.MODELS_BUCKET && bindings.FACE_INDEX && bindings.TURNSTILE_SECRET_KEY);
}

/** Probe provider metadata only. Never read a stored embedding to decide availability. */
export async function faceSearchProvider(bindings: CloudflareBindings) {
  const disabled = { available: false, populated: false };
  const bucket = bindings.MODELS_BUCKET;
  const index = bindings.FACE_INDEX;
  if (!bucket || !index || !faceSearchConfigured(bindings)) return disabled;
  try {
    const [description, validSizes] = await Promise.all([
      index.describe(),
      Promise.all(models.map(async ({ key, byteSize }) => (await bucket.head(key))?.size === byteSize)),
    ]);
    if (!validSizes.every(Boolean)) return disabled;
    // Cloudflare's v2 binding reports dimensions/vectorCount directly. Older
    // local bindings report config.dimensions/vectorsCount.
    const details = description as VectorizeIndexDetails | VectorizeIndexInfo;
    const valid = 'dimensions' in details
      ? details.dimensions === FACE_VECTOR_DIMENSIONS
      : 'dimensions' in details.config && details.config.dimensions === FACE_VECTOR_DIMENSIONS && details.config.metric === 'cosine';
    const count = 'vectorCount' in details ? details.vectorCount : details.vectorsCount;
    return { available: valid, populated: valid && count > 0 };
  } catch {
    return disabled;
  }
}
