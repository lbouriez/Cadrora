import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MaintenanceRunner } from '../../../src/server/maintenance/runner';
import { D1FaceSearchRepository } from '../../../src/server/repositories/faceSearchRepository';
import { D1MaintenanceRepository } from '../../../src/server/repositories/maintenanceRepository';
import { ownerFaceIndex } from '../../../src/server/repositories/ownerFaceIndex';
import { findEvent } from '../../../src/server/routes/public/data';
import { CloudflareFaceVectorService } from '../../../src/server/services/faceVectorSearch';
import { enqueueExpiredFacePurges } from '../../../src/server/routes/faceSearch';
import { CloudflareVectorDeleteService } from '../../../src/server/services/vectorize';
import { FACE_MODEL_ID } from '../../../src/shared/schemas/face';
import { galleryDatabase, migrateGallery, modelHead, seedGallery } from './galleryD1';

const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;
const now = '2030-03-09T17:00:01.000Z';
const expiry = '2030-03-10T13:00:00.000Z';
const eventId = '12345678-1234-1234-1234-123456789abc';
const faceId = 'a'.repeat(32);
const overlong = eventId + ':7:' + faceId;
const valid = 'é'.repeat(32);
let data: ReturnType<typeof galleryDatabase>;

beforeEach(() => {
  data = galleryDatabase(49);
  seedGallery(data.sqlite, 'public');
  const { sqlite } = data;
  sqlite.exec('BEGIN; PRAGMA defer_foreign_keys = ON');
  for (const table of ['events', 'imports', 'photos']) {
    sqlite.prepare(`UPDATE ${table} SET ${table === 'events' ? 'id' : 'event_id'} = ?`).run(eventId);
  }
  sqlite.exec("UPDATE photos SET face_state = 'failed'; COMMIT");
});
afterEach(() => data.sqlite.close());

function legacyReservations(vectorIds: string[], generation = 7) {
  const { sqlite } = data;
  sqlite.prepare('INSERT INTO face_partitions VALUES (?, ?, ?, ?, ?, ?)').run('part', eventId, generation, 0, vectorIds.length, now);
  for (const [i, id] of vectorIds.entries()) {
    sqlite.prepare('INSERT INTO faces VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      i ? 'face-' + i : faceId, eventId, 'photo-1', i, 'part', id, FACE_MODEL_ID, expiry, now,
    );
  }
  migrateGallery(sqlite, 49);
}

function worker() {
  const { db } = data;
  let clock = Date.parse(expiry);
  const deleteByIds = vi.fn((ids: string[]) => {
    if (ids.some((id) => !id || byteLength(id) > 64)) throw new Error('INVALID_PROVIDER_ID');
    return Promise.resolve();
  });
  const runner = new MaintenanceRunner({
    now: () => new Date(clock), repository: new D1MaintenanceRepository(db),
    storage: { get: vi.fn(), deleteMany: vi.fn() },
    vectors: new CloudflareVectorDeleteService({ deleteByIds } as unknown as VectorizeIndex),
  });
  return { runner, deleteByIds, advance: () => { clock += 60_000; } };
}

describe('upgrading legacy portrait reservations without a new indexing run', () => {
  it('reconciles a failed 71-byte reservation directly and retains the old gallery generation', async () => {
    const { sqlite, db } = data;
    legacyReservations([overlong]);
    expect(byteLength(overlong)).toBe(71);
    const { runner, deleteByIds } = worker();
    expect(await new D1FaceSearchRepository(db).enqueuePurge(eventId, now)).toBe(true);
    expect(await runner.run()).toBe(1);
    expect(deleteByIds).not.toHaveBeenCalled();
    expect(sqlite.prepare('SELECT state FROM maintenance_jobs').get()?.state).toBe('completed');
    expect(sqlite.prepare('SELECT * FROM faces').all()).toEqual([]);
    expect(sqlite.prepare('SELECT * FROM face_partitions').all()).toEqual([]);
    expect(sqlite.prepare('SELECT generation FROM face_generations').get()?.generation).toBe(8);
    expect(sqlite.prepare("SELECT value FROM usage_counters WHERE key='legacy_invalid_vector_ids_062'").get()?.value).toBe(1);
    expect(sqlite.prepare('SELECT state, face_state FROM photos').get()).toEqual({ state: 'published', face_state: 'disabled' });
  });

  it.each(['manual', 'scheduled'])('waits for the valid subset to succeed before completing a %s purge', async (kind) => {
    const { sqlite, db } = data;
    sqlite.exec("UPDATE photos SET face_state = 'ready'");
    legacyReservations([overlong, valid, 'é'.repeat(33)]);
    expect(byteLength(valid)).toBe(64);
    expect(sqlite.prepare('SELECT face_state FROM photos').get()?.face_state).toBe('failed');
    expect(sqlite.prepare('SELECT DISTINCT expires_at FROM faces').all()).toEqual([{ expires_at: expiry }]);
    const { runner, deleteByIds, advance } = worker();
    if (kind === 'manual') await new D1FaceSearchRepository(db).enqueuePurge(eventId, now);
    else expect(await enqueueExpiredFacePurges(db, expiry)).toBe(1);
    deleteByIds.mockRejectedValueOnce(new Error('provider offline'));
    expect(await runner.run()).toBe(1);
    expect(deleteByIds).toHaveBeenCalledWith([valid]);
    expect(sqlite.prepare('SELECT state FROM maintenance_jobs').get()?.state).toBe('pending');
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM faces').get()?.n).toBe(3);
    expect(sqlite.prepare('SELECT generation FROM face_generations').get()?.generation).toBe(7);
    advance();
    expect(await runner.run()).toBe(1);
    expect(await runner.run()).toBe(0);
    expect(deleteByIds.mock.calls).toEqual([[[valid]], [[valid]]]);
    expect(sqlite.prepare('SELECT state FROM maintenance_jobs').get()?.state).toBe('completed');
    expect(sqlite.prepare('SELECT generation FROM face_generations').get()?.generation).toBe(8);
    expect(sqlite.prepare('SELECT * FROM faces').all()).toEqual([]);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM photo_variants').get()?.n).toBe(4);
    expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it.each([0, 7])('resumes a legacy generation %i with the same expiry and the original valid ID', async (generation) => {
    const { db, sqlite } = data;
    legacyReservations([valid, overlong], generation);
    const event = await findEvent(db, eventId);
    if (!event) throw new Error('Expected a migrated gallery');
    const upsert = vi.fn().mockResolvedValue(undefined);
    const env = {
      DB: db, MODELS_BUCKET: { head: modelHead }, TURNSTILE_SECRET_KEY: 'synthetic',
      FACE_INDEX: { upsert, describe: () => Promise.resolve({ dimensions: 128, vectorCount: 1 }) },
    } as unknown as CloudflareBindings;
    const progress = await ownerFaceIndex(env, event, now);
    expect(progress).toMatchObject({ state: 'pending', generation, expiresAt: expiry, candidates: [{ id: 'photo-1' }] });
    const vectors = new CloudflareFaceVectorService(env.FACE_INDEX);
    const faces = [0, 1].map((faceNumber) => ({ faceNumber, embedding: Array.from({ length: 128 }, (_, i) => Number(i === 0)) }));
    const input = { modelId: FACE_MODEL_ID, generation: progress.generation, expiresAt: expiry, faces } as const;
    const repository = new D1FaceSearchRepository(db);
    expect(await repository.upsertPhotoFaces('photo-1', input, vectors, now, 2)).toBe(2);
    const rows = sqlite.prepare('SELECT face_number, vector_id, expires_at FROM faces ORDER BY face_number').all();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ face_number: 0, vector_id: valid, expires_at: expiry });
    expect(rows[1]?.vector_id).toMatch(/^[0-9a-f]{32}$/u);
    expect(rows[1]?.expires_at).toBe(expiry);
    expect(await repository.currentGeneration(eventId, now)).toBe(generation);
    expect(await ownerFaceIndex(env, event, now)).toMatchObject({ state: 'ready', generation, expiresAt: expiry });
  });

  it('reconstructs an empty gallery from a completed API purge without parsing UUIDs as numbers', () => {
    const { sqlite } = data;
    for (const suffix of ['7', '9812-abc']) {
      sqlite.prepare(`INSERT INTO maintenance_jobs (id, kind, state, payload_json, idempotency_key, available_at, created_at, updated_at)
        VALUES (?, 'purge_event_faces', 'completed', ?, ?, ?, ?, ?)`).run(
        suffix, JSON.stringify({ eventId }), 'purge_event_faces:' + eventId + ':' + suffix, now, now, now,
      );
    }
    migrateGallery(sqlite, 49);
    expect(sqlite.prepare('SELECT generation FROM face_generations').get()?.generation).toBe(8);
    expect(() => sqlite.prepare('INSERT INTO face_partitions VALUES (?, ?, ?, ?, ?, ?)').run(
      'old', eventId, 7, 0, 1, now,
    )).toThrow('FACE_GENERATION_CONFLICT');
  });
});
