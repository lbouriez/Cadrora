import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';

import type { EncodedVariant, ImageEncoder } from '../../../src/browser/images';
import { ImportRequestError, type ImportApi } from '../../../src/browser/jobs/ImportApi';
import type {
  ImportJournal,
  ImportJournalChunk,
  ImportJournalJob,
  NewImportJournal,
} from '../../../src/browser/jobs/ImportJournal';
import { ImportJournalWriteError, ImportPipeline, type ImportPipelineSnapshot } from '../../../src/browser/jobs/ImportPipeline';
import { rejectsFileRecords } from '../../../src/browser/jobs/journalFiles';
import type { Import, ImportCreateRequest, ImportDeclarePhotosRequest, RecoverablePhoto } from '../../../src/shared/schemas';

const TIMESTAMP = '2026-09-20T16:00:00.000Z';

class MemoryImportJournal implements ImportJournal {
  readonly chunks = new Map<number, ImportJournalChunk>();
  readonly files = new Map<number, File>();
  job: ImportJournalJob | undefined;

  create(value: NewImportJournal): Promise<void> {
    this.job = value.job;
    for (const chunk of value.chunks) this.chunks.set(chunk.number, chunk);
    for (const record of value.files) this.files.set(record.sourceIndex, record.file);
    return Promise.resolve();
  }

  getChunks(importId: string): Promise<ImportJournalChunk[]> {
    return Promise.resolve([...this.chunks.values()]
      .filter((chunk) => chunk.importId === importId)
      .sort((left, right) => left.number - right.number));
  }

  getFiles(_importId: string, sourceIndexes: number[]): Promise<Map<number, File>> {
    return Promise.resolve(new Map(
      sourceIndexes.flatMap((sourceIndex) => {
        const file = this.files.get(sourceIndex);
        return file ? ([[sourceIndex, file]] satisfies [number, File][]) : [];
      }),
    ));
  }

  getJob(importId: string): Promise<ImportJournalJob | undefined> {
    return Promise.resolve(this.job?.id === importId ? this.job : undefined);
  }

  async getNextUnfinishedChunk(importId: string): Promise<ImportJournalChunk | undefined> {
    return (await this.getChunks(importId)).find((chunk) => chunk.state !== 'finalized');
  }

  getResumable(eventId: string): Promise<ImportJournalJob | undefined> {
    return Promise.resolve(this.job?.eventId === eventId && (this.job.state === 'paused' || this.job.state === 'processing')
      ? this.job
      : undefined);
  }

  saveChunk(chunk: ImportJournalChunk, releasedSourceIndex?: number): Promise<void> {
    this.chunks.set(chunk.number, chunk);
    if (releasedSourceIndex !== undefined) this.files.delete(releasedSourceIndex);
    return Promise.resolve();
  }

  saveJob(job: ImportJournalJob): Promise<void> {
    this.job = job;
    return Promise.resolve();
  }
}

class RecordingImportApi implements ImportApi {
  readonly declared: ImportDeclarePhotosRequest[] = [];
  readonly created: ImportCreateRequest[] = [];
  readonly uploaded: EncodedVariant[] = [];

  constructor(private readonly failChunk?: number) {}

  checkDuplicates(eventId: string, hashes: string[]): Promise<string[]> {
    void eventId;
    void hashes;
    return Promise.resolve([]);
  }

  cancelImport(): Promise<void> { return Promise.resolve(); }

  createImport(eventId: string, request: ImportCreateRequest): Promise<Import> {
    this.created.push(request);
    return Promise.resolve({
      completedPhotos: 0,
      createdAt: TIMESTAMP,
      eventId,
      id: request.id,
      state: 'processing',
      totalPhotos: request.totalPhotos,
      updatedAt: TIMESTAMP,
    });
  }

  declarePhotos(_importId: string, request: ImportDeclarePhotosRequest): Promise<string[]> {
    this.declared.push(request);
    if (request.chunkNumber === this.failChunk) return Promise.reject(new Error('simulated tab or network interruption'));
    return Promise.resolve(request.photos.map((photo) => photo.id));
  }

  async finalizePhoto(): Promise<void> {}

  getRecoverablePhotos(): Promise<RecoverablePhoto[]> { return Promise.resolve([]); }

  uploadVariant(_photoId: string, variant: EncodedVariant): Promise<void> { this.uploaded.push(variant); return Promise.resolve(); }
}

function makeFiles(count: number): File[] {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  return Array.from({ length: count }, (_, index) => new File([jpeg, new Uint8Array([index & 255, index >> 8])], `photo-${index + 1}.jpg`, { type: 'image/jpeg' }));
}

function jpegWithOrientation(orientation: number): Uint8Array {
  const bytes = new Uint8Array(40);
  bytes.set([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
  bytes.set([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00], 12);
  bytes.set([0x01, 0x00, 0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orientation, 0x00, 0x00, 0x00], 20);
  bytes.set([0x00, 0x00, 0x00, 0x00, 0xff, 0xd9], 34);
  return bytes;
}

function createEncoder(encodedFiles: string[]): ImageEncoder {
  return {
    dispose: vi.fn(),
    encode: (file) => {
      encodedFiles.push(file.name);
      const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
      return Promise.resolve({
        height: 800,
        sourceContentType: 'image/jpeg',
        variants: [
          {
            blob,
            byteSize: blob.size,
            checksumSha256: '0'.repeat(64),
            contentType: 'image/jpeg',
            height: 480,
            name: 'thumb',
            width: 640,
          },
        ],
        width: 1_200,
      });
    },
  };
}

describe('ImportPipeline chunk journal and resume', () => {
  beforeEach(() => {
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ close: vi.fn(), height: 800, width: 1_200 }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
  }

  function localImport() {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    const snapshots: ImportPipelineSnapshot[] = [];
    const encoder = createEncoder([]);
    const pipeline = new ImportPipeline({ api, createEncoder: () => encoder, journal,
      onChange: (snapshot) => snapshots.push(snapshot) });
    return { journal, api, snapshots, encoder, pipeline };
  }

  it('parks both encoders, then wakes both without a second declaration', async () => {
    const { journal, api, snapshots, encoder, pipeline } = localImport();
    const waiting = deferred<void>();
    const proceed = deferred<void>();
    const encode = encoder.encode.bind(encoder);
    let started = 0;
    encoder.encode = async (file) => {
      if (++started === 2) waiting.resolve();
      await proceed.promise;
      return encode(file);
    };
    const run = pipeline.start('event-1', makeFiles(4));
    await waiting.promise;
    await pipeline.pause();
    proceed.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.uploaded).toHaveLength(0);
    expect(snapshots.at(-1)?.state).toBe('paused');
    await pipeline.resume(journal.job!.id);
    await run;
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 4, failedPhotos: 0, state: 'completed' });
    expect(api.declared).toHaveLength(1);
    expect(api.uploaded).toHaveLength(4);
  });

  it('discards a cancelled preflight even if it finishes late during another batch', async () => {
    const { api, snapshots, pipeline } = localImport();
    const waiting = deferred<void>();
    const proceed = deferred<string[]>();
    vi.spyOn(api, 'checkDuplicates').mockImplementationOnce(() => { waiting.resolve(); return proceed.promise; });
    const run = pipeline.start('event-1', makeFiles(4));
    await waiting.promise;
    await pipeline.cancel();
    expect(snapshots.at(-1)?.state).toBe('cancelled');
    await pipeline.start('event-2', makeFiles(1));
    proceed.resolve([]);
    await run;
    expect(api.created.map((creation) => creation.totalPhotos)).toEqual([1]);
    expect(api.uploaded).toHaveLength(1);
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 1, state: 'completed' });
  });

  it('allows another start after IndexedDB rejects the initial write', async () => {
    const { journal, api, snapshots, pipeline } = localImport();
    vi.spyOn(journal, 'create').mockRejectedValueOnce(new DOMException('Storage full', 'QuotaExceededError'));
    await expect(pipeline.start('event-1', makeFiles(2))).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(snapshots.at(-1)?.state).toBe('idle');
    expect(api.created).toHaveLength(0);
    await pipeline.start('event-1', makeFiles(1));
    expect(api.created).toHaveLength(1);
    expect(snapshots.at(-1)?.state).toBe('completed');
  });

  it('only requests byte storage for file cloning failures, not for quota, key or unrelated storage errors', () => {
    expect(rejectsFileRecords(new DOMException('Error preparing Blob/File data to be stored in object store', 'UnknownError'))).toBe(true);
    expect(rejectsFileRecords(new DOMException('Cannot clone the source', 'DataCloneError'))).toBe(true);
    for (const code of ['QuotaExceededError', 'ConstraintError', 'AbortError']) {
      expect(rejectsFileRecords(new DOMException('Could not store a File', code))).toBe(false);
    }
    expect(rejectsFileRecords(new DOMException('The connection is closed', 'UnknownError'))).toBe(false);
  });

  it('distinguishes an unwritten journal from a resumable network error and allows a fresh start', async () => {
    const { journal, api, snapshots, pipeline } = localImport();
    vi.spyOn(journal, 'create').mockRejectedValueOnce(new DOMException('Unable to save', 'UnknownError'));
    await expect(pipeline.start('event-1', makeFiles(2))).rejects.toBeInstanceOf(ImportJournalWriteError);
    expect(snapshots.at(-1)).toMatchObject({ state: 'idle' });
    expect(api.created).toHaveLength(0);
    await pipeline.start('event-1', makeFiles(1));
    expect(snapshots.at(-1)?.state).toBe('completed');
  });

  it('reconstructs byte-backed photos only as encoder slots become available', async () => {
    const { journal, snapshots, pipeline, encoder } = localImport();
    const create = journal.create.bind(journal);
    vi.spyOn(journal, 'create').mockImplementationOnce((value) => create({
      ...value, chunks: value.chunks.map((chunk) => ({ ...chunk, sourceStorage: 'bytes' })),
    }));
    const reads = vi.spyOn(journal, 'getFiles');
    const ready = deferred<void>();
    const release = deferred<void>();
    const encode = encoder.encode.bind(encoder);
    let encoders = 0;
    encoder.encode = async (file) => {
      if (++encoders === 2) ready.resolve();
      await release.promise;
      return encode(file);
    };
    const run = pipeline.start('event-1', makeFiles(4));
    await ready.promise;
    expect(reads.mock.calls.map(([, indexes]) => indexes)).toEqual([[0], [1]]);
    release.resolve();
    await run;
    expect(reads.mock.calls.map(([, indexes]) => indexes)).toEqual([[0], [1], [2], [3]]);
    expect(snapshots.at(-1)?.state).toBe('completed');
  });

  it('serializes cancellation with server creation even when its response is delayed', async () => {
    const { journal, api, snapshots, pipeline } = localImport();
    const creation = deferred<void>();
    const sent = deferred<void>();
    const create = api.createImport.bind(api);
    vi.spyOn(api, 'createImport').mockImplementationOnce(async (...args) => {
      sent.resolve();
      await creation.promise;
      return create(...args);
    });
    const cancel = vi.spyOn(api, 'cancelImport');
    const run = pipeline.start('event-1', makeFiles(1));
    await sent.promise;
    const stopped = pipeline.cancel();
    expect(cancel).not.toHaveBeenCalled();
    creation.resolve();
    await Promise.all([run, stopped]);
    expect(cancel).toHaveBeenCalledOnce();
    expect(api.uploaded).toHaveLength(0);
    expect(journal.job?.state).toBe('cancelled');
    expect(snapshots.at(-1)?.state).toBe('cancelled');
  });

  it('reconciles a lost final response without declaring, encoding or uploading again', async () => {
    const { journal, api, snapshots, pipeline } = localImport();
    vi.spyOn(api, 'finalizePhoto').mockRejectedValueOnce(new TypeError('Connection closed after commit'));
    const { importId } = await pipeline.start('event-1', makeFiles(1));
    expect(snapshots.at(-1)?.state).toBe('paused');
    vi.spyOn(api, 'createImport').mockResolvedValueOnce({
      id: importId!, eventId: 'event-1', createdAt: TIMESTAMP, updatedAt: TIMESTAMP,
      totalPhotos: 1, completedPhotos: 1, state: 'completed',
    });
    await pipeline.resume(importId!);
    expect(journal.job?.state).toBe('completed');
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 1, failedPhotos: 0, state: 'completed' });
    expect(api.declared).toHaveLength(1);
    expect(api.uploaded).toHaveLength(1);
  });

  it('confirms a lost acknowledgement in the first chunk before continuing with the next 50 photos', async () => {
    const { journal, api, snapshots, pipeline, encoder } = localImport();
    const finalize = vi.spyOn(api, 'finalizePhoto').mockRejectedValueOnce(new TypeError('Connection closed after commit'));
    const { importId } = await pipeline.start('event-1', makeFiles(100));
    expect(journal.files.size).toBe(51);
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 49, state: 'paused' });
    vi.spyOn(api, 'createImport').mockResolvedValueOnce({
      id: importId!, eventId: 'event-1', createdAt: TIMESTAMP, updatedAt: TIMESTAMP,
      totalPhotos: 100, completedPhotos: 50, state: 'processing',
    });
    const reads = vi.spyOn(journal, 'getFiles');
    const recovery = vi.spyOn(api, 'getRecoverablePhotos');
    const encode = vi.spyOn(encoder, 'encode');
    finalize.mockClear();
    await pipeline.resume(importId!);
    expect(api.declared.map(row => row.chunkNumber)).toEqual([0, 0, 1]);
    expect(recovery).toHaveBeenCalledOnce();
    expect(finalize).toHaveBeenCalledTimes(51);
    expect(reads.mock.calls.flatMap(([, indexes]) => indexes)).toEqual(Array.from({ length: 50 }, (_, n) => n + 50));
    expect(encode).toHaveBeenCalledTimes(50);
    expect(api.uploaded).toHaveLength(100);
    expect(journal.files.size).toBe(0);
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 100, failedPhotos: 0, state: 'completed' });
  });

  it('finishes at full storage when only the second photo still appears in the recovery list', async () => {
    const { journal, api, snapshots, pipeline } = localImport();
    vi.spyOn(api, 'finalizePhoto').mockRejectedValueOnce(new TypeError('Lost reply')).mockRejectedValueOnce(new TypeError('Offline'));
    const { importId } = await pipeline.start('event-1', makeFiles(2));
    const chunk = journal.chunks.get(0)!;
    chunk.sourceStorage = 'bytes';
    const { id, filename, sourceSha256 } = chunk.photos[1]!;
    vi.spyOn(api, 'createImport').mockResolvedValueOnce({
      id: importId!, eventId: 'event-1', createdAt: TIMESTAMP, updatedAt: TIMESTAMP,
      totalPhotos: 2, completedPhotos: 1, state: 'processing',
    });
    vi.spyOn(api, 'getRecoverablePhotos').mockResolvedValueOnce([{
      id, filename, keepOriginals: false, sourceSha256: sourceSha256!, missingVariants: [],
    }]);
    const upload = vi.spyOn(api, 'uploadVariant').mockRejectedValue(new ImportRequestError(413, 'STORAGE_QUOTA_EXCEEDED', 'Full'));
    const reads = vi.spyOn(journal, 'getFiles');
    await pipeline.resume(importId!);
    expect(reads).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(journal.files.size).toBe(0);
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 2, failedPhotos: 0, state: 'completed' });
  });

  it('keeps a real conflict pending while confirming a lost reply in the same chunk', async () => {
    const { journal, api, snapshots, pipeline } = localImport();
    const finalize = vi.spyOn(api, 'finalizePhoto').mockRejectedValueOnce(new TypeError('Lost reply'))
      .mockRejectedValueOnce(new TypeError('Offline'));
    const { importId } = await pipeline.start('event-1', makeFiles(2));
    const [first, second] = journal.chunks.get(0)!.photos;
    vi.spyOn(api, 'createImport').mockResolvedValueOnce({
      id: importId!, eventId: 'event-1', createdAt: TIMESTAMP, updatedAt: TIMESTAMP,
      totalPhotos: 2, completedPhotos: 1, state: 'processing',
    });
    vi.spyOn(api, 'getRecoverablePhotos').mockResolvedValueOnce([{
      id: second!.id, filename: second!.filename, sourceSha256: second!.sourceSha256!,
      keepOriginals: false, missingVariants: ['thumb'],
    }]);
    const upload = vi.spyOn(api, 'uploadVariant').mockRejectedValue(new ImportRequestError(409, 'VARIANT_CONFLICT', 'Conflict'));
    finalize.mockClear();
    await pipeline.resume(importId!);
    expect(finalize).toHaveBeenCalledExactlyOnceWith(first!.id, expect.any(AbortSignal));
    expect(upload).toHaveBeenCalledExactlyOnceWith(second!.id, expect.objectContaining({ name: 'thumb' }), expect.any(AbortSignal));
    expect([...journal.files.keys()]).toEqual([second!.sourceIndex]);
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 1, failedPhotos: 1, state: 'paused' });
  });

  it('requires the matching source before trusting a pending variant list', async () => {
    const { journal, api, pipeline } = localImport();
    const finalize = vi.spyOn(api, 'finalizePhoto').mockRejectedValueOnce(new TypeError('Offline'));
    const { importId } = await pipeline.start('event-1', makeFiles(1));
    const { id, filename } = journal.chunks.get(0)!.photos[0]!;
    vi.spyOn(api, 'getRecoverablePhotos').mockResolvedValueOnce([{
      id, filename, sourceSha256: '0'.repeat(64), keepOriginals: false, missingVariants: [],
    }]);
    await expect(pipeline.resume(importId!)).rejects.toMatchObject({ status: 409, code: 'PHOTO_ID_CONFLICT' });
    expect(finalize).toHaveBeenCalledOnce();
    expect(journal.files.size).toBe(1);
  });

  it('reads a legacy source only after D1 reports incomplete variants', async () => {
    const { journal, api, pipeline } = localImport();
    vi.spyOn(api, 'uploadVariant').mockRejectedValueOnce(new TypeError('Offline'));
    const { importId } = await pipeline.start('event-1', makeFiles(1));
    delete journal.chunks.get(0)!.photos[0]!.sourceSha256;
    const reads = vi.spyOn(journal, 'getFiles');
    const finalize = vi.spyOn(api, 'finalizePhoto').mockRejectedValueOnce(
      new ImportRequestError(409, 'VARIANTS_INCOMPLETE', 'Incomplete'),
    );
    await pipeline.resume(importId!);
    expect(finalize).toHaveBeenCalledBefore(reads);
    expect(finalize).toHaveBeenCalledTimes(2);
    expect(api.uploaded).toHaveLength(1);
    expect(journal.files.size).toBe(0);
    expect(journal.job?.state).toBe('completed');
  });

  it('resumes after the last upload without encoding or sending already accepted bytes', async () => {
    const { journal, api, snapshots, pipeline, encoder } = localImport();
    const finalize = vi.spyOn(api, 'finalizePhoto').mockRejectedValueOnce(new TypeError('Offline before finalizing'));
    const encode = vi.spyOn(encoder, 'encode');
    const { importId } = await pipeline.start('event-1', makeFiles(1));
    const { id, sourceSha256, filename } = journal.chunks.get(0)!.photos[0]!;
    vi.spyOn(api, 'getRecoverablePhotos').mockResolvedValueOnce([{
      id, filename, keepOriginals: false, sourceSha256: sourceSha256!, missingVariants: [],
    }]);
    journal.files.clear();
    await pipeline.resume(importId!);
    expect(finalize).toHaveBeenCalledTimes(2);
    expect(encode).toHaveBeenCalledOnce();
    expect(api.uploaded).toHaveLength(1);
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 1, state: 'completed' });
  });

  it('resumes a staged replacement without resending it after the last upload', async () => {
    const { api, snapshots, pipeline } = localImport();
    vi.spyOn(api, 'finalizePhoto').mockRejectedValueOnce(new TypeError('Offline before finalizing'));
    const { importId } = await pipeline.start('event-1', makeFiles(1), 'UTC', false, 'target');
    await pipeline.resume(importId!);
    expect(api.uploaded).toHaveLength(1);
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 1, state: 'completed' });
  });

  it('skips identical files within one selection and hashes only future imports', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    const files = makeFiles(2);
    const renamedCopy = new File([await files[0]!.arrayBuffer()], 'renamed.jpg', { type: 'image/jpeg' });
    const encodedFiles: string[] = [];
    const pipeline = new ImportPipeline({ api, createEncoder: () => createEncoder(encodedFiles), journal });

    const result = await pipeline.start('event-1', [files[0]!, renamedCopy, files[1]!]);

    expect(result.rejected).toMatchObject([{ code: 'DUPLICATE_IMAGE', file: renamedCopy }]);
    expect(api.created[0]?.totalPhotos).toBe(2);
    expect(api.declared[0]?.photos).toHaveLength(2);
    expect(api.declared[0]?.photos[0]?.sourceSha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(encodedFiles).toEqual([files[0]!.name, files[1]!.name]);
  });

  it('honours a smaller confirmed server batch without declaring the discarded tail', async () => {
    const { journal, api, snapshots, pipeline } = localImport();
    vi.spyOn(api, 'createImport').mockRejectedValueOnce(new Error('offline'));
    await expect(pipeline.start('event-1', makeFiles(51))).rejects.toThrow('offline');
    const id = journal.job!.id;
    vi.spyOn(api, 'createImport').mockResolvedValueOnce({
      id, eventId: 'event-1', createdAt: TIMESTAMP, updatedAt: TIMESTAMP,
      totalPhotos: 50, completedPhotos: 50, state: 'completed',
    });
    await pipeline.resume(id);
    expect(snapshots.at(-1)).toMatchObject({ totalPhotos: 50, completedPhotos: 50, state: 'completed' });
    expect(api.declared).toHaveLength(0);
    expect(api.uploaded).toHaveLength(0);
  });

  it('skips matching hashes already recorded in the same gallery before opening an import', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    vi.spyOn(api, 'checkDuplicates').mockImplementation((_eventId, hashes) => Promise.resolve(hashes.slice(0, 1)));
    const files = makeFiles(2);
    const pipeline = new ImportPipeline({ api, createEncoder: () => createEncoder([]), journal });

    const result = await pipeline.start('event-1', files);

    expect(result.rejected).toMatchObject([{ code: 'DUPLICATE_IMAGE', file: files[0] }]);
    expect(api.created[0]?.totalPhotos).toBe(1);
    expect(api.declared[0]?.photos).toMatchObject([{ filename: files[1]!.name }]);
  });

  it('does not create an import when every selected file is already present', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    vi.spyOn(api, 'checkDuplicates').mockImplementation((_eventId, hashes) => Promise.resolve(hashes));
    const pipeline = new ImportPipeline({ api, createEncoder: () => createEncoder([]), journal });

    const result = await pipeline.start('event-1', makeFiles(2));

    expect(result.rejected).toHaveLength(2);
    expect(result.rejected.every((item) => item.code === 'DUPLICATE_IMAGE')).toBe(true);
    expect(api.created).toHaveLength(0);
    expect(journal.job).toBeUndefined();
  });

  it('declares a 200-photo journal as exactly four ordered chunks of 50', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    const encodedFiles: string[] = [];
    const snapshots: ImportPipelineSnapshot[] = [];
    const declarations: number[] = [];
    const pipeline = new ImportPipeline({
      onChunkDeclared: (number) => declarations.push(number),
      api,
      createEncoder: () => createEncoder(encodedFiles),
      journal,
      now: () => new Date(TIMESTAMP),
      onChange: (snapshot) => snapshots.push(snapshot),
    });

    await pipeline.start('event-200', makeFiles(200));
    expect(declarations).toEqual([0, 1, 2, 3]);

    expect(api.declared.map(({ chunkNumber, photos }) => ({ chunkNumber, size: photos.length }))).toEqual([
      { chunkNumber: 0, size: 50 },
      { chunkNumber: 1, size: 50 },
      { chunkNumber: 2, size: 50 },
      { chunkNumber: 3, size: 50 },
    ]);
    expect([...journal.chunks.values()].map((chunk) => chunk.photos.length)).toEqual([50, 50, 50, 50]);
    expect([...journal.chunks.values()].every((chunk) => chunk.state === 'finalized')).toBe(true);
    expect(encodedFiles).toHaveLength(200);
    expect(journal.job).toMatchObject({ state: 'completed', totalPhotos: 200 });
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 200, failedPhotos: 0, state: 'completed', totalPhotos: 200 });
  });

  it('carries a real EXIF capture instant into the declared photo', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    const bytes = await readFile('tests/fixtures/nearby-amelia-exif.jpg');
    const photo = new File([bytes], 'nearby-amelia-exif.jpg', { type: 'image/jpeg' });
    const pipeline = new ImportPipeline({
      api,
      createEncoder: () => createEncoder([]),
      journal,
      now: () => new Date(TIMESTAMP),
    });

    await pipeline.start('demo-ai-face-search', [photo], 'America/Toronto');

    expect(api.declared[0]?.photos[0]).toMatchObject({
      capturedAt: '2026-08-30T18:02:00.000Z',
      filename: 'nearby-amelia-exif.jpg',
    });
  });

  it('uploads the exact source bytes when originals were selected for the import', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    const file = makeFiles(1)[0]!;
    const pipeline = new ImportPipeline({ api, createEncoder: () => createEncoder([]), journal });
    await pipeline.start('event-1', [file], 'UTC', true);

    expect(api.created[0]).toMatchObject({ keepOriginals: true });
    expect(journal.job?.keepOriginals).toBe(true);
    const original = api.uploaded.find((variant) => variant.name === 'original');
    expect(original?.byteSize).toBe(file.size);
    expect(original?.contentType).toBe('image/jpeg');
    expect(new Uint8Array(await original!.blob.arrayBuffer())).toEqual(new Uint8Array(await file.arrayBuffer()));
    expect(original?.checksumSha256).toMatch(/^[a-f0-9]{64}$/u);
  });

  it('records the camera dimensions for an unmodified EXIF-rotated original', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    const file = new File([jpegWithOrientation(6).buffer as ArrayBuffer], 'rotated.jpg', { type: 'image/jpeg' });
    const pipeline = new ImportPipeline({ api, createEncoder: () => createEncoder([]), journal });
    await pipeline.start('event-rotated', [file], 'UTC', true);

    expect(api.declared[0]?.photos[0]).toMatchObject({ width: 800, height: 1_200 });
    expect(api.uploaded.find((variant) => variant.name === 'original')).toMatchObject({ width: 1_200, height: 800 });
  });

  it('resumes a 200-photo journal at the first unfinished 50-photo chunk after interruption', async () => {
    const journal = new MemoryImportJournal();
    const firstApi = new RecordingImportApi(2);
    const firstEncodedFiles: string[] = [];
    const interrupted = new ImportPipeline({
      api: firstApi,
      createEncoder: () => createEncoder(firstEncodedFiles),
      journal,
      now: () => new Date(TIMESTAMP),
    });

    await expect(interrupted.start('event-resume-200', makeFiles(200))).rejects.toThrow('simulated tab or network interruption');
    const importId = journal.job?.id;
    expect(importId).toBeDefined();
    expect(firstApi.declared.map((request) => request.chunkNumber)).toEqual([0, 1, 2]);
    expect(firstEncodedFiles).toHaveLength(100);
    expect([...journal.chunks.values()].map((chunk) => chunk.state)).toEqual([
      'finalized',
      'finalized',
      'uploading',
      'pending',
    ]);
    expect(journal.job?.state).toBe('paused');

    const resumeApi = new RecordingImportApi();
    const resumedEncodedFiles: string[] = [];
    const resumedSnapshots: ImportPipelineSnapshot[] = [];
    const resumed = new ImportPipeline({
      api: resumeApi,
      createEncoder: () => createEncoder(resumedEncodedFiles),
      journal,
      now: () => new Date(TIMESTAMP),
      onChange: (snapshot) => resumedSnapshots.push(snapshot),
    });
    await resumed.resume(importId!);

    expect(resumeApi.declared.map(({ chunkNumber, photos }) => ({ chunkNumber, size: photos.length }))).toEqual([
      { chunkNumber: 2, size: 50 },
      { chunkNumber: 3, size: 50 },
    ]);
    expect(resumedEncodedFiles).toHaveLength(100);
    expect(journal.job).toMatchObject({ id: importId, state: 'completed', totalPhotos: 200 });
    expect(resumedSnapshots).toContainEqual(expect.objectContaining({ completedPhotos: 100, state: 'processing', totalPhotos: 200 }));
    expect(resumedSnapshots.at(-1)).toMatchObject({ completedPhotos: 200, failedPhotos: 0, state: 'completed' });
  });

  it('retries a 119-photo import refused before the server created it', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    const create = vi.spyOn(api, 'createImport');
    create.mockRejectedValueOnce(new ImportRequestError(503, 'SERVICE_UNAVAILABLE', 'Try again.'));
    const snapshots: ImportPipelineSnapshot[] = [];
    const pipeline = new ImportPipeline({
      api, createEncoder: () => createEncoder([]), journal,
      onChange: (snapshot) => snapshots.push(snapshot),
    });

    await expect(pipeline.start('event-119', makeFiles(119))).rejects.toThrow('Try again.');
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 0, state: 'failed', totalPhotos: 119 });
    expect(journal.job).toMatchObject({ state: 'paused', totalPhotos: 119 });

    await pipeline.resume(journal.job!.id);
    expect(create).toHaveBeenCalledTimes(2);
    expect(api.declared.map(({ photos }) => photos.length)).toEqual([50, 50, 19]);
    expect(journal.job?.state).toBe('completed');
  });

  it('restarts the same pipeline after a failed variant without reloading the page', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    const upload = vi.spyOn(api, 'uploadVariant').mockRejectedValueOnce(new ImportRequestError(503, 'SERVICE_UNAVAILABLE', 'Try again.'));
    const snapshots: ImportPipelineSnapshot[] = [];
    const pipeline = new ImportPipeline({
      api, createEncoder: () => createEncoder([]), journal,
      onChange: (snapshot) => snapshots.push(snapshot),
    });

    const result = await pipeline.start('event-1', makeFiles(1));
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 0, failedPhotos: 1, state: 'paused' });
    expect(journal.job?.state).toBe('paused');

    await pipeline.resume(result.importId!);

    expect(api.created).toHaveLength(2);
    expect(api.declared).toHaveLength(2);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(journal.job?.state).toBe('completed');
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 1, failedPhotos: 0, state: 'completed' });
  });

  it.each([
    [413, 'STORAGE_QUOTA_EXCEEDED'],
    [503, 'WORKER_RESOURCE_LIMIT'],
    [503, 'D1_DAILY_QUOTA_EXCEEDED'],
  ])('surfaces a blocking %i %s response, stops the chunk, and keeps it resumable', async (status, code) => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    const blocked = new ImportRequestError(status, code, 'Upload blocked.');
    vi.spyOn(api, 'uploadVariant').mockRejectedValueOnce(blocked);
    const snapshots: ImportPipelineSnapshot[] = [];
    const pipeline = new ImportPipeline({
      api, createEncoder: () => createEncoder([]), journal,
      onChange: (snapshot) => snapshots.push(snapshot),
    });

    await expect(pipeline.start('event-1', makeFiles(1))).rejects.toBe(blocked);
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 0, failedPhotos: 1, state: 'failed' });
    expect(journal.job?.state).toBe('paused');
    expect(journal.chunks.get(0)?.state).toBe('failed');
    expect(journal.chunks.get(0)?.photos[0]?.errorCode).toBe(code);
    expect(api.created).toHaveLength(1);
    expect(api.declared).toHaveLength(1);
  });

  it('counts one failed photo only once across repeated resume attempts', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    vi.spyOn(api, 'uploadVariant')
      .mockRejectedValueOnce(new ImportRequestError(503, 'SERVICE_UNAVAILABLE', 'Try again.'))
      .mockRejectedValueOnce(new ImportRequestError(503, 'SERVICE_UNAVAILABLE', 'Try again.'));
    const snapshots: ImportPipelineSnapshot[] = [];
    const pipeline = new ImportPipeline({
      api, createEncoder: () => createEncoder([]), journal,
      onChange: (snapshot) => snapshots.push(snapshot),
    });

    const result = await pipeline.start('event-1', makeFiles(1));
    await pipeline.resume(result.importId!);
    expect(snapshots.at(-1)).toMatchObject({ failedPhotos: 1, state: 'paused' });

    await pipeline.resume(result.importId!);
    expect(snapshots.at(-1)).toMatchObject({ completedPhotos: 1, failedPhotos: 0, state: 'completed' });
  });

  it('cancels a failed local journal when the server import does not exist', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    vi.spyOn(api, 'createImport').mockRejectedValueOnce(new ImportRequestError(503, 'SERVICE_UNAVAILABLE', 'Try again.'));
    vi.spyOn(api, 'cancelImport').mockRejectedValueOnce(new ImportRequestError(404, 'IMPORT_NOT_FOUND', 'Missing.'));
    const pipeline = new ImportPipeline({ api, createEncoder: () => createEncoder([]), journal });

    await expect(pipeline.start('event-1', makeFiles(1))).rejects.toThrow('Try again.');
    await pipeline.cancel();
    expect(journal.job?.state).toBe('cancelled');
  });

  it('cancels a paused browser journal after reconnecting before it exists on the server', async () => {
    const journal = new MemoryImportJournal();
    const api = new RecordingImportApi();
    vi.spyOn(api, 'createImport').mockRejectedValueOnce(new ImportRequestError(503, 'SERVICE_UNAVAILABLE', 'Try again.'));
    vi.spyOn(api, 'cancelImport').mockRejectedValueOnce(new ImportRequestError(404, 'IMPORT_NOT_FOUND', 'Missing.'));
    const first = new ImportPipeline({ api, createEncoder: () => createEncoder([]), journal });
    await expect(first.start('event-1', makeFiles(1))).rejects.toThrow('Try again.');

    const reconnected = new ImportPipeline({ api, createEncoder: () => createEncoder([]), journal });
    const savedJob = (await journal.getResumable('event-1'))!;
    const getJob = vi.spyOn(journal, 'getJob').mockRejectedValueOnce(new Error('Second read unavailable'));
    await reconnected.cancel(savedJob);
    expect(getJob).not.toHaveBeenCalled();
    expect(journal.job?.state).toBe('cancelled');
    await expect(journal.getResumable('event-1')).resolves.toBeUndefined();
  });
});
