import type { JournalFile, NewImportJournal } from './ImportJournal';

export interface ByteSource extends Omit<JournalFile, 'file'> {
  bytes: ArrayBuffer;
  lastModified: number;
  name: string;
  type: string;
}

export type StoredSource = JournalFile | ByteSource;
export type ByteWrite = { name: string; version: number; journal: NewImportJournal };

export function restoreSource(row: StoredSource): File {
  return 'file' in row ? row.file : new File([row.bytes], row.name, { type: row.type, lastModified: row.lastModified });
}

// Some WebKit storage contexts accept ordinary records but reject a File
// during the asynchronous IDB write. Never retry quota or key conflicts.
export function rejectsFileRecords(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'DataCloneError'
    || (error.name === 'UnknownError' && /blob|file/iu.test(error.message)));
}

export async function storeByteSources(db: IDBDatabase, journal: NewImportJournal, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const worker = new Worker(new URL('./journalFiles.worker.ts', import.meta.url), { type: 'module' });
  const cancel = () => worker.postMessage(null);
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Error('Unable to save the local import journal.'));
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (data === 'stored') resolve();
        else if (data === 'quota') reject(new DOMException('Insufficient local storage.', 'QuotaExceededError'));
        else fail();
      };
      signal?.addEventListener('abort', cancel, { once: true });
      worker.postMessage({ name: db.name, version: db.version, journal } satisfies ByteWrite);
    });
  } finally {
    signal?.removeEventListener('abort', cancel);
    worker.terminate();
  }
}
