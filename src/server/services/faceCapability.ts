import { FACE_VECTOR_DIMENSIONS } from './faceVectorSearch';

export const MODEL_KEYS = new Map([
  ['v1/face_detection_yunet_2023mar.onnx', 'models/v1/face_detection_yunet_2023mar.onnx'],
  ['v1/face_recognition_sface_2021dec.onnx', 'models/v1/face_recognition_sface_2021dec.onnx'],
]);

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
    const [description, models] = await Promise.all([
      index.describe(),
      Promise.all([...MODEL_KEYS.values()].map((key) => bucket.head(key))),
    ]);
    if (!models.every((item) => item && item.size > 0)) return disabled;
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
