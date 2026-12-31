const encoder = new TextEncoder();

export function validVectorId(id: string): boolean {
  return id.length > 0 && encoder.encode(id).byteLength <= 64;
}

export interface VectorDeleteService {
  deleteMany(ids: string[]): Promise<void>;
}

export class CloudflareVectorDeleteService implements VectorDeleteService {
  constructor(private readonly index?: VectorizeIndex) {}

  async deleteMany(ids: string[]): Promise<void> {
    // Pre-upgrade D1 intent can include IDs the provider cannot accept.
    // Never truncate or hash an ID on deletion, which could target a different vector.
    const accepted = ids.filter(validVectorId);
    if (accepted.length === 0) return;
    if (!this.index) throw new Error('FACE_INDEX_UNAVAILABLE');

    for (let offset = 0; offset < accepted.length; offset += 1_000) {
      await this.index.deleteByIds(accepted.slice(offset, offset + 1_000));
    }
  }
}
