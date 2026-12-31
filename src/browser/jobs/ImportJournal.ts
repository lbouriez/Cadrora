import type { AcceptedSourceImageType, ExifOrientation } from '../images';
import { rejectsFileRecords, restoreSource, storeByteSources, type StoredSource } from './journalFiles';

export type ImportJobState = 'cancelled' | 'completed' | 'paused' | 'processing';
export type ImportChunkJournalState = 'finalized' | 'pending' | 'uploading' | 'failed';
export type ImportPhotoJournalState = 'finalized' | 'pending' | 'failed';

export interface ImportJournalJob {
  createdAt: string;
  eventId: string;
  id: string;
  keepOriginals?: boolean;
  replacementPhotoId?: string;
  state: ImportJobState;
  totalPhotos: number;
  updatedAt: string;
}

export interface ImportJournalPhoto {
  capturedAt?: string;
  contentType: AcceptedSourceImageType;
  errorCode?: string;
  filename: string;
  height: number;
  id: string;
  orientation?: ExifOrientation;
  sourceIndex: number;
  sortKey: string;
  sourceSha256?: string;
  state: ImportPhotoJournalState;
  width: number;
}

export interface ImportJournalChunk {
  importId: string;
  number: number;
  photos: ImportJournalPhoto[];
  sourceStorage?: 'bytes';
  state: ImportChunkJournalState;
  updatedAt: string;
}

export interface JournalFile {
  file: File;
  importId: string;
  sourceIndex: number;
}

export interface NewImportJournal {
  chunks: ImportJournalChunk[];
  files: JournalFile[];
  job: ImportJournalJob;
}

export interface ImportJournal {
  create(value: NewImportJournal, signal?: AbortSignal): Promise<void>;
  getChunks(importId: string): Promise<ImportJournalChunk[]>;
  getFiles(importId: string, sourceIndexes: number[]): Promise<Map<number, File>>;
  getJob(importId: string): Promise<ImportJournalJob | undefined>;
  getNextUnfinishedChunk(importId: string): Promise<ImportJournalChunk | undefined>;
  getResumable(eventId: string, replacementPhotoId?: string): Promise<ImportJournalJob | undefined>;
  saveChunk(chunk: ImportJournalChunk, releasedSourceIndex?: number): Promise<void>;
  saveJob(job: ImportJournalJob): Promise<void>;
}

type JournalStores = { jobs: IDBObjectStore; chunks: IDBObjectStore; files: IDBObjectStore };

function importRange(id: string): IDBKeyRange {
  return IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
}

function removeImport(stores: JournalStores, id: string): void {
  stores.files.delete(importRange(id));
  stores.chunks.delete(importRange(id));
  stores.jobs.delete(id);
}

// Version-one journals can retain a finished source inside an unfinished
// chunk. Read only keys and chunk metadata, never the file or fallback bytes.
function releaseFinalizedSources({ chunks, files }: JournalStores, id: string): void {
  const range = importRange(id);
  const keys = files.getAllKeys(range);
  keys.onsuccess = () => {
    const remaining = new Set(keys.result.map((key) => (key as [string, number])[1]));
    if (!remaining.size) return;
    const request = chunks.openCursor(range);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      for (const photo of (cursor.value as ImportJournalChunk).photos) {
        if (photo.state === 'finalized' && remaining.has(photo.sourceIndex)) files.delete([id, photo.sourceIndex]);
      }
      cursor.continue();
    };
  };
}

const DATABASE_NAME = 'cadrora-import-journal';
const DATABASE_VERSION = 1;
const JOB_STORE = 'jobs';
const CHUNK_STORE = 'chunks';
const FILE_STORE = 'files';

/** IndexedDB keeps browser-side source files and durable 50-photo work journals for resume. */
export class IndexedDbImportJournal implements ImportJournal {
  private constructor(private readonly database: IDBDatabase) {}

  static async open(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<IndexedDbImportJournal> {
    if (!factory) throw new Error('IndexedDB is unavailable; import resume cannot be enabled.');
    const request = factory.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      const jobs = database.createObjectStore(JOB_STORE, { keyPath: 'id' });
      jobs.createIndex('eventId', 'eventId', { unique: false });
      database.createObjectStore(CHUNK_STORE, { keyPath: ['importId', 'number'] });
      database.createObjectStore(FILE_STORE, { keyPath: ['importId', 'sourceIndex'] });
    };
    const database = await requestToPromise(request);
    database.onversionchange = () => database.close();
    const journal = new IndexedDbImportJournal(database);
    // Older releases left source files behind. Remove those rows on first
    // open without forcing other tabs to close for a schema upgrade.
    await journal.write((stores) => {
      const request = stores.jobs.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const job = cursor.value as ImportJournalJob;
        if (job.state === 'completed' || job.state === 'cancelled') removeImport(stores, job.id);
        else releaseFinalizedSources(stores, job.id);
        cursor.continue();
      };
    });
    return journal;
  }

  close(): void {
    this.database.close();
  }

  async create(value: NewImportJournal, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    try {
      await this.write(({ jobs, files, chunks }) => {
        const [first, ...rest] = value.files;
        const addBatch = () => {
          jobs.add(value.job);
          for (const chunk of value.chunks) chunks.add(chunk);
          for (const file of rest) files.add(file);
        };
        // WebKit can stall the rollback if it rejects a File with other
        // requests already queued. Try one real source first, then enqueue
        // the remaining records in the same transaction on success.
        if (first) files.add(first).onsuccess = addBatch;
        else addBatch();
      });
    } catch (error) {
      if (!rejectsFileRecords(error)) throw error;
      await storeByteSources(this.database, value, signal);
    }
  }

  /** Clear exactly the server-confirmed IDs, including any paused replacements. */
  async clearCancelled(eventId: string, cancelledIds: string[], originalsOnly = false): Promise<void> {
    const cancelled = new Set(cancelledIds);
    await this.write((stores) => {
      // Limit IndexedDB work to jobs still on this device, even when the
      // owner receives confirmations from multiple earlier cancellations.
      const request = stores.jobs.index('eventId').openCursor(eventId);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const job = cursor.value as ImportJournalJob;
        if (cancelled.has(job.id) && (!originalsOnly || job.keepOriginals)) removeImport(stores, job.id);
        cursor.continue();
      };
    });
  }

  async getChunks(importId: string): Promise<ImportJournalChunk[]> {
    return this.request<ImportJournalChunk[]>(CHUNK_STORE, 'readonly', (store) =>
      store.getAll(importRange(importId)) as IDBRequest<ImportJournalChunk[]>,
    );
  }

  async getFiles(importId: string, sourceIndexes: number[]): Promise<Map<number, File>> {
    const transaction = this.database.transaction(FILE_STORE, 'readonly');
    const store = transaction.objectStore(FILE_STORE);
    const files = new Map<number, File>();
    for (const index of new Set(sourceIndexes)) {
      const request = readOne<StoredSource | undefined>(store, [importId, index]);
      request.onsuccess = () => {
        if (request.result) files.set(index, restoreSource(request.result));
      };
    }
    await transactionToPromise(transaction);
    return files;
  }

  async getJob(importId: string): Promise<ImportJournalJob | undefined> {
    return this.request<ImportJournalJob | undefined>(JOB_STORE, 'readonly', (store) =>
      readOne<ImportJournalJob | undefined>(store, importId),
    );
  }

  async getNextUnfinishedChunk(importId: string): Promise<ImportJournalChunk | undefined> {
    return (await this.getChunks(importId)).find((chunk) => chunk.state !== 'finalized');
  }

  async getResumable(eventId: string, replacementPhotoId?: string): Promise<ImportJournalJob | undefined> {
    const jobs = await this.request<ImportJournalJob[]>(JOB_STORE, 'readonly', (store) =>
      readAllFromIndex<ImportJournalJob>(store.index('eventId'), eventId),
    );
    return jobs
      .filter((job) => (job.state === 'processing' || job.state === 'paused') && job.replacementPhotoId === replacementPhotoId)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
  }

  async saveChunk(chunk: ImportJournalChunk, releasedSourceIndex?: number): Promise<void> {
    await this.write(({ jobs, files, chunks }) => {
      const request = readOne<ImportJournalJob | undefined>(jobs, chunk.importId);
      request.onsuccess = () => {
        // Never resurrect files or metadata after a concurrent purge.
        if (!request.result) return;
        chunks.put(chunk);
        jobs.put({ ...request.result, updatedAt: chunk.updatedAt });
        if (releasedSourceIndex !== undefined) files.delete([chunk.importId, releasedSourceIndex]);
      };
    });
  }

  async saveJob(job: ImportJournalJob): Promise<void> {
    await this.write((stores) => {
      if (job.state === 'completed' || job.state === 'cancelled') {
        removeImport(stores, job.id);
        return;
      }
      const request = readOne<ImportJournalJob | undefined>(stores.jobs, job.id);
      request.onsuccess = () => {
        if (request.result) stores.jobs.put(job);
      };
    });
  }

  async usage(importId: string): Promise<{ count: number; bytes: number }> {
    const transaction = this.database.transaction(FILE_STORE, 'readonly');
    const request = transaction.objectStore(FILE_STORE).openCursor(importRange(importId));
    let bytes = 0;
    let count = 0;
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const row = cursor.value as StoredSource;
      bytes += 'file' in row ? row.file.size : row.bytes.byteLength;
      count++;
      cursor.continue();
    };
    await transactionToPromise(transaction);
    return { count, bytes };
  }

  /** Forget only the selected local resume point. A newer writer wins. */
  async forget(job: ImportJournalJob): Promise<boolean> {
    let forgotten = false;
    await this.write((stores) => {
      const request = readOne<ImportJournalJob | undefined>(stores.jobs, job.id);
      request.onsuccess = () => {
        const current = request.result;
        if (!current || current.eventId !== job.eventId || current.updatedAt !== job.updatedAt ||
          current.state !== job.state) return;
        removeImport(stores, job.id);
        forgotten = true;
      };
    });
    return forgotten;
  }

  private async request<T>(
    storeName: string,
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const transaction = this.database.transaction(storeName, mode);
    const request = operation(transaction.objectStore(storeName));
    const [value] = await Promise.all([requestToPromise(request), transactionToPromise(transaction)]);
    return value;
  }

  private async write(operation: (stores: JournalStores) => void): Promise<void> {
    const transaction = this.database.transaction([JOB_STORE, CHUNK_STORE, FILE_STORE], 'readwrite');
    try {
      operation({
        jobs: transaction.objectStore(JOB_STORE),
        chunks: transaction.objectStore(CHUNK_STORE),
        files: transaction.objectStore(FILE_STORE),
      });
    } catch (error) {
      transaction.abort();
      throw error;
    }
    await transactionToPromise(transaction);
  }
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function transactionToPromise(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted.'));
    transaction.onerror = (event) => {
      const request = event.target as IDBRequest<unknown> | null;
      reject(request?.error ?? transaction.error ?? new Error('IndexedDB transaction failed.'));
    };
  });
}

// IndexedDB exposes `any` result payloads. These are the sole typed boundary;
// persisted values are produced by this module before being read back.
function readAllFromIndex<T>(index: IDBIndex, key: IDBValidKey): IDBRequest<T[]> {
  return index.getAll(key) as IDBRequest<T[]>;
}

function readOne<T>(store: IDBObjectStore, key: IDBValidKey): IDBRequest<T> {
  return store.get(key) as IDBRequest<T>;
}
