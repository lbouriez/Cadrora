import type { ByteSource, ByteWrite } from './journalFiles';

// Only dedicated workers expose this API. Synchronous reading here keeps the
// IDB transaction active without blocking the UI or buffering the entire batch.
declare const FileReaderSync: new () => { readAsArrayBuffer(file: Blob): ArrayBuffer };

const controller = new AbortController();
self.onmessageerror = () => self.postMessage('failed');
self.onmessage = ({ data }: MessageEvent<ByteWrite | null>) => {
  if (data === null) controller.abort();
  else void store(data).then(() => self.postMessage('stored'), (error: unknown) => {
    self.postMessage(error instanceof DOMException && error.name === 'QuotaExceededError' ? 'quota' : 'failed');
  });
};

async function store({ name, version, journal }: ByteWrite): Promise<void> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(name, version);
    // Only the main journal can create or migrate its stores.
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onblocked = () => reject(new Error('Journal open blocked.'));
    open.onerror = () => reject(open.error ?? new Error('Cannot open the import journal.'));
    open.onsuccess = () => resolve(open.result);
  });
  try {
    controller.signal.throwIfAborted();
    const reader = new FileReaderSync();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(['jobs', 'chunks', 'files'], 'readwrite');
      let failure: unknown;
      transaction.oncomplete = () => resolve();
      transaction.onerror = (event) => { failure ??= (event.target as IDBRequest<unknown>).error; };
      transaction.onabort = () => reject(failure instanceof Error ? failure
        : transaction.error ?? new Error('Import journal transaction aborted.'));
      const files = transaction.objectStore('files');
      let index = 0;
      // Issue the next read only once the preceding add has succeeded. An
      // error or cancellation rolls back the job, chunks and every source.
      const writeNext = () => {
        try {
          controller.signal.throwIfAborted();
          const row = journal.files[index++];
          if (!row) return;
          const { file, importId, sourceIndex } = row;
          const bytes = reader.readAsArrayBuffer(file);
          const source: ByteSource = { importId, sourceIndex, name: file.name, type: file.type, lastModified: file.lastModified, bytes };
          files.add(source).onsuccess = writeNext;
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
      try {
        const saved = transaction.objectStore('jobs').add(journal.job);
        const chunks = transaction.objectStore('chunks');
        for (const chunk of journal.chunks) chunks.add({ ...chunk, sourceStorage: 'bytes' });
        saved.onsuccess = writeNext;
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    });
  } finally {
    database.close();
  }
}
