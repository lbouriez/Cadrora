import { AdminFaceIndexSchema, AdminFaceResultSchema, FACE_MODEL_ID, PurgeFacesResponseSchema } from '../../shared/schemas/face';
import type { AdminFaceIndex } from '../../shared/schemas/face';

const galleryPath = (eventId: string) => `/api/v1/admin/galleries/${encodeURIComponent(eventId)}`;

async function fetchIndex(path: string, options: RequestInit = {}) {
  const response = await fetch(path, { ...options, credentials: 'same-origin', cache: 'no-store' });
  if (response.status === 413) throw new Error('FACE_QUOTA');
  if (!response.ok) throw new Error('FACE_INDEX_FAILED');
  return response;
}

export async function getOwnerFaceIndex(eventId: string, signal: AbortSignal) {
  const response = await fetchIndex(`${galleryPath(eventId)}/face-index`, { signal });
  return AdminFaceIndexSchema.parse(await response.json());
}

export async function purgeGalleryFaces(eventId: string) {
  const response = await fetchIndex(`${galleryPath(eventId)}/purge-faces`, { method: 'POST' });
  return PurgeFacesResponseSchema.parse(await response.json());
}

export type FaceProgress = Pick<AdminFaceIndex, 'scanned' | 'total'>;

/** One prepared photo at a time. Only D1 progress survives interruption. */
export async function indexGalleryFaces(
  eventId: string,
  progress: AdminFaceIndex,
  expiresAt: string,
  signal: AbortSignal,
  onProgress: (progress: FaceProgress) => void,
) {
  signal.throwIfAborted();
  if (progress.state !== 'pending' || progress.source !== 'import' || !progress.candidates.length) return;
  const engine = await (await import('../../browser/faces')).FaceInference.load();
  try {
    let batch = progress;
    while (batch.candidates.length) {
      let scanned = batch.scanned;
      for (const photo of batch.candidates) {
        signal.throwIfAborted();
        const id = encodeURIComponent(photo.id);
        const response = await fetchIndex(`${galleryPath(eventId)}/face-index/photos/${id}`, { signal });
        const bitmap = await createImageBitmap(await response.blob());
        const faces: { faceNumber: number; embedding: number[] }[] = [];
        try {
          signal.throwIfAborted();
          const detected = await engine.detect(bitmap);
          if (detected.length > 100) throw new Error('FACE_COUNT');
          for (const [faceNumber, face] of detected.entries()) {
            signal.throwIfAborted();
            faces.push({ faceNumber, embedding: await engine.embed(bitmap, face) });
          }
          signal.throwIfAborted();
          const saved = await fetchIndex(`/api/v1/admin/photos/${id}/faces`, {
            signal, method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              modelId: FACE_MODEL_ID, generation: batch.generation, revision: photo.revision, expiresAt, faces,
            }),
          });
          const result = AdminFaceResultSchema.parse(await saved.json());
          if (result.photoId !== photo.id || result.indexed !== faces.length) throw new Error('FACE_INDEX_FAILED');
        } finally {
          bitmap.close();
          for (const face of faces) face.embedding.fill(0);
        }
        signal.throwIfAborted();
        onProgress({ scanned: ++scanned, total: batch.total });
      }
      const updated = await getOwnerFaceIndex(eventId, signal);
      if (updated.state !== 'pending' || !updated.candidates.length) break;
      if (updated.scanned <= batch.scanned && updated.candidates[0]?.id === batch.candidates[0]?.id) {
        throw new Error('FACE_INDEX_FAILED');
      }
      batch = updated;
    }
  } finally {
    await engine.release();
  }
}
