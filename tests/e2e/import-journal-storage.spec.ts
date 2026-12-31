import { expect, test } from '@playwright/test';

test.skip(process.env.CADRORA_E2E_BUILD === 'true' || (process.env.CADRORA_SITE || 'cadrora') !== 'cadrora',
  'Uses the browser journal module served by Vite in the Cadrora development profile.');

// The Playwright project and the browser project have separate TypeScript roots.
// Describe just the operations called across the dynamic Vite import boundary.
type JournalModule = {
  IndexedDbImportJournal: { open(): Promise<{
    create(data: object): Promise<void>;
    getJob(id: string): Promise<object | undefined>;
    getChunks(id: string): Promise<{ photos: { state: string }[] }[]>;
    getFiles(id: string, indexes: number[]): Promise<Map<number, File>>;
    usage(id: string): Promise<{ count: number; bytes: number }>;
    saveChunk(chunk: object, releasedIndex: number): Promise<void>;
    saveJob(job: object): Promise<void>;
    close(): void;
  }> };
};

test('recovers sources after a reload when IndexedDB refuses File objects', async ({ page }) => {
  const fixture = { path: '/src/browser/jobs/ImportJournal.ts', id: 'batch', modified: 1728000000123 };
  await page.goto('/fr/');
  const saved = await page.evaluate(async ({ path, id, modified }) => {
    const { IndexedDbImportJournal } = await import(path) as JournalModule;
    const journal = await IndexedDbImportJournal.open();
    const add = Reflect.get(IDBObjectStore.prototype, 'add');
    const attempted: string[] = [];
    // Reproduce the File-specific WebKit failure. All other writes use the real database.
    IDBObjectStore.prototype.add = function (value: unknown, key?: IDBValidKey) {
      attempted.push(this.name);
      if (this.name === 'files' && value && typeof value === 'object' && 'file' in value && value.file instanceof File) {
        throw new DOMException('Error preparing Blob/File data to be stored in object store', 'UnknownError');
      }
      return add.call(this, value, key);
    };
    const batch = (importId: string, duplicate = false) => {
      const updatedAt = new Date(modified).toISOString();
      const files = [[255, 0, 128], [10, 13]].map((bytes, i) => ({
        file: new File([new Uint8Array(bytes)], `été-${i}.jpg`, { type: 'image/jpeg', lastModified: modified + i }),
        importId, sourceIndex: duplicate ? 0 : i,
      }));
      const photos = files.map(({ file, sourceIndex }, i) => ({
        contentType: file.type, filename: file.name, id: `photo-${i}`, height: 1, width: 1, sourceIndex, sortKey: String(i), state: 'pending',
      }));
      return {
        job: { id: importId, eventId: 'gallery', createdAt: updatedAt, updatedAt, state: 'paused', totalPhotos: files.length },
        chunks: [{ importId, number: 0, photos, state: 'pending', updatedAt }], files,
      };
    };
    try {
      await journal.create(batch(id));
      // A duplicate source key must roll back the first source, the chunk and the job.
      const rejected = await journal.create(batch('invalid', true)).then(() => false, () => true);
      return {
        attempted, rejected, invalid: await journal.usage('invalid'),
        noJob: !await journal.getJob('invalid'), noChunks: !(await journal.getChunks('invalid')).length,
      };
    } finally {
      IDBObjectStore.prototype.add = add;
      journal.close();
    }
  }, fixture);
  // A file rejection must have no previously queued writes. A real WebKit
  // transaction can otherwise stay open and prevent the recovery write.
  expect(saved).toEqual({ attempted: ['files', 'files'], rejected: true, invalid: { count: 0, bytes: 0 }, noJob: true, noChunks: true });

  await page.reload();
  const resumed = await page.evaluate(async ({ path, id }) => {
    const { IndexedDbImportJournal } = await import(path) as JournalModule;
    const journal = await IndexedDbImportJournal.open();
    try {
      const job = await journal.getJob(id);
      const [chunk] = await journal.getChunks(id);
      if (!job || !chunk) throw new Error('Missing import checkpoint after reload');
      const before = await journal.usage(id);
      const files = await journal.getFiles(id, [0, 1]);
      const sources = await Promise.all([...files.values()].map(async file => ({
        name: file.name, type: file.type, modified: file.lastModified, bytes: [...new Uint8Array(await file.arrayBuffer())],
      })));
      chunk.photos[0].state = 'finalized';
      await journal.saveChunk(chunk, 0);
      const remaining = [...(await journal.getFiles(id, [0, 1])).keys()];
      const pending = await journal.usage(id);
      await journal.saveJob({ ...job, state: 'cancelled' });
      return { before, sources, remaining, pending, after: await journal.usage(id), readable: (await journal.getFiles(id, [0, 1])).size };
    } finally { journal.close(); }
  }, fixture);
  expect(resumed).toEqual({
    before: { count: 2, bytes: 5 },
    sources: [
      { name: 'été-0.jpg', type: 'image/jpeg', modified: fixture.modified, bytes: [255, 0, 128] },
      { name: 'été-1.jpg', type: 'image/jpeg', modified: fixture.modified + 1, bytes: [10, 13] },
    ],
    remaining: [1], pending: { count: 1, bytes: 2 }, after: { count: 0, bytes: 0 }, readable: 0,
  });
});
