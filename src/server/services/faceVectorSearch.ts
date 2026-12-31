import { CloudflareVectorDeleteService, validVectorId } from './vectorize';

export const FACE_VECTOR_DIMENSIONS = 128;
export const FACE_QUERY_TOP_K = 100;
export const FACE_COSINE_THRESHOLD = 0.363;

export interface FaceVectorMetadata {
  eventId: string;
  faceId: string;
  generation: number;
  partitionId: string;
  photoId: string;
}

export interface FaceVectorMatch {
  score: number;
  vectorId: string;
}

export interface FaceVectorQueryResult {
  matches: FaceVectorMatch[];
  saturated: boolean;
}

export interface FaceVectorWrite {
  id: string;
  embedding: number[];
  metadata: FaceVectorMetadata;
}

export interface FaceVectorService {
  available(): boolean;
  delete(id: string): Promise<void>;
  deleteBatch?(ids: string[]): Promise<void>;
  query(embedding: number[], eventId: string, generation: number, partitionId?: string): Promise<FaceVectorQueryResult>;
  upsert(id: string, embedding: number[], metadata: FaceVectorMetadata): Promise<void>;
  upsertBatch?(writes: FaceVectorWrite[]): Promise<void>;
}

export function faceNamespace(eventId: string, generation: number): string {
  return `face:${eventId}:generation:${generation}`;
}

async function providerNamespace(eventId: string, generation: number): Promise<string> {
  const value = faceNamespace(eventId, generation);
  const bytes = new TextEncoder().encode(value);
  if (bytes.byteLength <= 64) return value;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class CloudflareFaceVectorService implements FaceVectorService {
  constructor(private readonly index?: VectorizeIndex) {}

  available(): boolean {
    return Boolean(this.index);
  }

  async delete(id: string): Promise<void> {
    await this.deleteBatch([id]);
  }

  async deleteBatch(ids: string[]): Promise<void> {
    await new CloudflareVectorDeleteService(this.index).deleteMany(ids);
  }

  async upsert(id: string, embedding: number[], metadata: FaceVectorMetadata): Promise<void> {
    await this.upsertBatch([{ id, embedding, metadata }]);
  }

  async upsertBatch(writes: FaceVectorWrite[]): Promise<void> {
    if (!this.index) throw new Error('FACE_INDEX_UNAVAILABLE');
    const vectors = await Promise.all(writes.map(async ({ id, embedding, metadata }) => {
      if (!validVectorId(id)) throw new Error('INVALID_FACE_VECTOR_ID');
      if (embedding.length !== FACE_VECTOR_DIMENSIONS || embedding.some((value) => !Number.isFinite(value))) {
        throw new Error('INVALID_FACE_EMBEDDING');
      }
      return {
        id,
        namespace: await providerNamespace(metadata.eventId, metadata.generation),
        values: embedding,
        metadata: { partition_id: metadata.partitionId },
      };
    }));
    await this.index.upsert(vectors);
  }

  async query(
    embedding: number[],
    eventId: string,
    generation: number,
    partitionId?: string,
  ): Promise<FaceVectorQueryResult> {
    if (!this.index) throw new Error('FACE_INDEX_UNAVAILABLE');
    const filter: VectorizeVectorMetadataFilter | undefined = partitionId ? { partition_id: partitionId } : undefined;
    const result = await this.index.query(embedding, {
      topK: FACE_QUERY_TOP_K,
      namespace: await providerNamespace(eventId, generation),
      returnMetadata: 'none',
      returnValues: false,
      ...(filter ? { filter } : {}),
    });
    return {
      saturated: result.matches.length >= FACE_QUERY_TOP_K,
      matches: result.matches
        .filter((match) => match.score >= FACE_COSINE_THRESHOLD)
        .map((match) => ({ vectorId: match.id, score: match.score })),
    };
  }
}
