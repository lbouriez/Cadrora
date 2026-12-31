import type { RecoverablePhoto } from '../../shared/schemas';
import { IMPORT_CHUNK_SIZE } from '../../shared/constants';
import {
  ImageProcessingError,
  createImageEncoder,
  type ImageEncoder,
  type ValidatedImageFile,
  validateImageFile,
} from '../images';
import { ConcurrencyLimiter, mapWithConcurrency } from './concurrency';
import { declarationFromJournal, ImportRequestError, type ImportApi } from './ImportApi';
import type {
  ImportJournal,
  ImportJournalChunk,
  ImportJournalJob,
  ImportJournalPhoto,
  JournalFile,
} from './ImportJournal';
import { originalVariant, sourceSha256 } from './sourceFile';

export class ImportJournalWriteError extends Error {}

export type ImportPipelineState = 'cancelled' | 'cancelling' | 'completed' | 'idle' | 'paused' | 'preparing' | 'processing' | 'failed';

export interface ImportPipelineSnapshot {
  completedPhotos: number;
  currentChunk?: number;
  etaSeconds?: number;
  failedPhotos: number;
  importId?: string;
  state: ImportPipelineState;
  totalPhotos: number;
}

export interface RejectedImportFile {
  code: 'CORRUPT_IMAGE' | 'DUPLICATE_IMAGE' | 'ORIGINAL_TOO_LARGE' | 'UNSUPPORTED_IMAGE';
  file: File;
}

export interface ImportStartResult {
  importId?: string;
  rejected: RejectedImportFile[];
}

export interface ImportPipelineOptions {
  api: ImportApi;
  createEncoder?: () => ImageEncoder;
  journal: ImportJournal;
  now?: () => Date;
  onChange?: (snapshot: ImportPipelineSnapshot) => void;
  onChunkDeclared?: (chunkNumber: number) => void;
}

/**
 * Browser-only resumable import orchestrator. Declarations are durable chunks
 * of at most 50, image work is capped at two encodes, and all variants share
 * one three-request upload limiter.
 */
export class ImportPipeline {
  private abortController: AbortController | undefined;
  private activeImportId: string | undefined;
  private readonly waiters = new Set<() => void>();
  private creating: ReturnType<ImportApi['createImport']> | undefined;
  private processActive = false;
  private currentChunk: number | undefined;
  private readonly createEncoder: () => ImageEncoder;
  private completedPhotos = 0;
  private failedPhotos = 0;
  private startedAt = 0;
  private state: ImportPipelineState = 'idle';
  private totalPhotos = 0;
  private readonly now: () => Date;
  private readonly listeners = new Set<(snapshot: ImportPipelineSnapshot) => void>();

  constructor(private readonly options: ImportPipelineOptions) {
    this.createEncoder = options.createEncoder ?? createImageEncoder;
    this.now = options.now ?? (() => new Date());
    if (options.onChange) this.listeners.add(options.onChange);
  }

  subscribe(listener: (snapshot: ImportPipelineSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => this.listeners.delete(listener);
  }

  async start(eventId: string, files: File[], timeZone = 'UTC', keepOriginals = false, replacementPhotoId?: string): Promise<ImportStartResult> {
    const signal = this.prepare();
    let prepared: Awaited<ReturnType<ImportPipeline['preflight']>>;
    let job: ImportJournalJob;
    try {
      prepared = await this.preflight(files, timeZone, keepOriginals, signal);
      signal.throwIfAborted();
      if (!replacementPhotoId) {
        const seen = new Set<string>();
        const unique: typeof prepared.accepted = [];
        for (const candidate of prepared.accepted) {
          if (seen.has(candidate.sourceSha256)) prepared.rejected.push({ code: 'DUPLICATE_IMAGE', file: candidate.file });
          else {
            seen.add(candidate.sourceSha256);
            unique.push(candidate);
          }
        }
        const existing = new Set<string>();
        for (let index = 0; index < unique.length; index += IMPORT_CHUNK_SIZE) {
          const hashes = unique.slice(index, index + IMPORT_CHUNK_SIZE).map((candidate) => candidate.sourceSha256);
          for (const hash of await this.options.api.checkDuplicates(eventId, hashes, signal)) existing.add(hash);
          signal.throwIfAborted();
        }
        prepared.accepted = unique.filter((candidate) => {
          if (!existing.has(candidate.sourceSha256)) return true;
          prepared.rejected.push({ code: 'DUPLICATE_IMAGE', file: candidate.file });
          return false;
        });
      }
      if (prepared.accepted.length === 0) {
        this.state = 'idle';
        this.emit();
        return { rejected: prepared.rejected };
      }
      const importId = crypto.randomUUID();
      const now = this.now().toISOString();
      job = {
        createdAt: now, eventId, id: importId, keepOriginals,
        ...(replacementPhotoId ? { replacementPhotoId } : {}),
        state: 'processing', totalPhotos: prepared.accepted.length, updatedAt: now,
      };
      const chunks = buildChunks(importId, prepared.accepted, now);
      const journalFiles: JournalFile[] = prepared.accepted.map(({ file, sourceIndex }) => ({ file, importId, sourceIndex }));
      try {
        await this.options.journal.create({ chunks, files: journalFiles, job }, signal);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'QuotaExceededError') throw error;
        throw new ImportJournalWriteError('Could not save a local resume point.');
      }
    } catch (error) {
      if (signal.aborted) return { rejected: [] };
      // A failed storage transaction has no server import to resume.
      this.state = 'idle';
      this.emit();
      throw error;
    }
    if (signal.aborted) {
      await this.saveJobState(job, 'cancelled');
      return { rejected: [] };
    }
    await this.run(job, signal);
    return { importId: job.id, rejected: prepared.rejected };
  }

  private prepare(importId?: string): AbortSignal {
    if (this.state === 'preparing' || this.state === 'processing' || this.state === 'paused' || this.state === 'cancelling') {
      throw new Error('An import is already active.');
    }
    const controller = new AbortController();
    this.abortController = controller;
    this.activeImportId = importId;
    this.currentChunk = undefined;
    this.completedPhotos = 0;
    this.failedPhotos = 0;
    this.totalPhotos = 0;
    this.startedAt = 0;
    this.state = 'preparing';
    this.emit();
    return controller.signal;
  }

  async resume(importId: string): Promise<void> {
    // A user pause keeps all workers parked. A failed chunk needs a new run.
    if (this.activeImportId === importId && this.state === 'paused') {
      if (this.processActive) {
        this.state = 'processing';
        this.releaseWorkers();
        this.emit();
        return;
      }
      this.state = 'idle';
    }
    const signal = this.prepare(importId);
    let job: ImportJournalJob;
    try {
      job = await this.requireJob(importId);
      if (job.state === 'cancelled' || job.state === 'completed') throw new Error('No resumable import was found.');
      const chunks = await this.options.journal.getChunks(importId);
      if (signal.aborted) return;
      this.completedPhotos = chunks.flatMap((chunk) => chunk.photos).filter((photo) => photo.state === 'finalized').length;
      this.failedPhotos = chunks.flatMap((chunk) => chunk.photos).filter((photo) => photo.state === 'failed').length;
      await this.saveJobState(job, 'processing');
    } catch (error) {
      if (signal.aborted) return;
      this.state = 'idle';
      this.activeImportId = undefined;
      this.emit();
      throw error;
    }
    if (!signal.aborted) await this.run(job, signal);
  }

  private async run(job: ImportJournalJob, signal: AbortSignal): Promise<void> {
    this.activeImportId = job.id;
    this.totalPhotos = job.totalPhotos;
    this.startedAt = Date.now();
    this.processActive = true;
    this.state = 'processing';
    this.emit();
    try {
      signal.throwIfAborted();
      // Let creation settle before any cancellation request. The stable id
      // also lets the server reconcile a lost last acknowledgement on retry.
      const creation = this.options.api.createImport(job.eventId, {
        id: job.id, totalPhotos: job.totalPhotos, keepOriginals: job.keepOriginals === true,
        ...(job.replacementPhotoId ? { replacementPhotoId: job.replacementPhotoId } : {}),
      });
      this.creating = creation;
      const remote = await creation;
      signal.throwIfAborted();
      const shortened = remote.state === 'completed' && remote.totalPhotos < job.totalPhotos
        && remote.completedPhotos === remote.totalPhotos && !job.replacementPhotoId;
      if (remote.id !== job.id || remote.eventId !== job.eventId || (!shortened && remote.totalPhotos !== job.totalPhotos)) {
        throw new Error('Import identity changed.');
      }
      if (remote.state === 'cancelled' || remote.state === 'completed') {
        await this.finish({ ...job, totalPhotos: remote.totalPhotos }, remote.state, signal);
        return;
      }
      await this.process(job, signal, remote.completedPhotos);
    } catch (error) {
      if (signal.aborted) return;
      this.processActive = false;
      this.state = 'failed';
      this.emit();
      await this.saveJobState(job, 'paused');
      throw error;
    } finally {
      if (this.abortController?.signal === signal) {
        this.processActive = false;
        this.creating = undefined;
        this.currentChunk = undefined;
      }
    }
  }

  private async finish(job: ImportJournalJob, state: 'completed' | 'cancelled', signal?: AbortSignal): Promise<void> {
    await this.saveJobState(job, state);
    if (signal?.aborted) return;
    this.totalPhotos = job.totalPhotos;
    if (state === 'completed') {
      this.completedPhotos = job.totalPhotos;
      this.failedPhotos = 0;
    }
    this.state = state;
    this.currentChunk = undefined;
    this.emit();
  }

  async pause(): Promise<void> {
    if (this.state !== 'processing' || !this.activeImportId) return;
    const signal = this.abortController?.signal;
    this.state = 'paused';
    this.emit();
    const job = await this.options.journal.getJob(this.activeImportId);
    if (!job || signal?.aborted || this.state !== 'paused') return;
    await this.saveJobState(job, 'paused');
  }

  async cancel(resumableJob?: ImportJournalJob): Promise<void> {
    if (this.state === 'cancelling') return;
    if (resumableJob && this.state === 'idle') this.activeImportId = resumableJob.id;
    if (!this.activeImportId && this.state === 'preparing') {
      this.abortController?.abort();
      this.state = 'cancelled';
      this.emit();
      return;
    }
    if (!this.activeImportId || this.state === 'completed' || this.state === 'cancelled') return;
    const importId = this.activeImportId;
    this.abortController?.abort();
    this.releaseWorkers();
    this.state = 'cancelling';
    this.emit();
    try {
      await this.creating?.catch(() => undefined);
      const job = resumableJob?.id === importId ? resumableJob : await this.requireJob(importId);
      let completed = false;
      try {
        const result = await this.options.api.cancelImport(job.id);
        completed = result?.state === 'completed';
      } catch (error) {
        if (!(error instanceof ImportRequestError && error.code === 'IMPORT_NOT_FOUND')) throw error;
      }
      await this.finish(job, completed ? 'completed' : 'cancelled');
    } catch (error) {
      this.state = 'failed';
      this.emit();
      throw error;
    }
  }

  private async preflight(files: File[], timeZone: string, keepOriginals: boolean, signal: AbortSignal): Promise<{
    accepted: (ValidatedImageFile & { sourceIndex: number; sourceSha256: string })[];
    rejected: RejectedImportFile[];
  }> {
    const results = await mapWithConcurrency(files, 2, async (file, sourceIndex) => {
      signal.throwIfAborted();
      try {
        if (keepOriginals && file.size > 100 * 1024 * 1024) {
          return { error: { code: 'ORIGINAL_TOO_LARGE' as const }, file, sourceIndex } as const;
        }
        const validated = await validateImageFile(file, timeZone);
        signal.throwIfAborted();
        return { sourceIndex, validated, sourceSha256: await sourceSha256(file) } as const;
      } catch (error) {
        if (error instanceof ImageProcessingError && (error.code === 'CORRUPT_IMAGE' || error.code === 'UNSUPPORTED_IMAGE')) {
          return { error, file, sourceIndex } as const;
        }
        throw error;
      }
    });

    const accepted: (ValidatedImageFile & { sourceIndex: number; sourceSha256: string })[] = [];
    const rejected: RejectedImportFile[] = [];
    for (const result of results) {
      if ('validated' in result && result.sourceSha256) accepted.push({ ...result.validated, sourceIndex: result.sourceIndex, sourceSha256: result.sourceSha256 });
      else if ('error' in result && result.error && result.file) {
        rejected.push({
          code: result.error.code === 'ORIGINAL_TOO_LARGE' ? 'ORIGINAL_TOO_LARGE' : result.error.code === 'CORRUPT_IMAGE' ? 'CORRUPT_IMAGE' : 'UNSUPPORTED_IMAGE',
          file: result.file,
        });
      }
    }
    return { accepted, rejected };
  }

  private async process(job: ImportJournalJob, signal: AbortSignal, remoteCompleted: number): Promise<void> {
    const importId = job.id;
    const encoder = this.createEncoder();
    const uploadLimiter = new ConcurrencyLimiter(3);
    try {
      for (;;) {
        await this.waitForCheckpoint(signal);
        const chunk = await this.options.journal.getNextUnfinishedChunk(importId);
        await this.waitForCheckpoint(signal);
        if (!chunk) break;
        const interrupted = chunk.state === 'uploading' || chunk.state === 'failed';
        this.currentChunk = chunk.number;
        chunk.state = 'uploading';
        chunk.updatedAt = this.now().toISOString();
        await this.options.journal.saveChunk(chunk);
        this.emit();

        await this.waitForCheckpoint(signal);
        await this.options.api.declarePhotos(
          importId,
          { chunkNumber: chunk.number, photos: chunk.photos.map(declarationFromJournal) },
          signal,
        );
        signal.throwIfAborted();
        this.options.onChunkDeclared?.(chunk.number);
        // A previous Worker may already have accepted the last bytes. Only
        // retry variants D1 still needs, even if the encoder has since changed.
        const missing = new Map<string, RecoverablePhoto['missingVariants']>();
        const confirmFirst = new Set<string>();
        if (interrupted) {
          const recovery = job.replacementPhotoId ? [] : await this.options.api.getRecoverablePhotos(job.eventId);
          signal.throwIfAborted();
          const unconfirmed = new Map(chunk.photos.filter(photo => photo.state !== 'finalized').map(photo => [photo.id, photo]));
          for (const row of recovery) {
            const photo = unconfirmed.get(row.id);
            if (!photo?.sourceSha256) continue;
            if (photo.sourceSha256 !== row.sourceSha256) {
              throw new ImportRequestError(409, 'PHOTO_ID_CONFLICT', 'Import source changed.');
            }
            missing.set(photo.id, row.missingVariants);
            unconfirmed.delete(photo.id);
          }
          // The recovery list omits finished photos. A higher server count
          // can mean D1 finalized a photo before its reply reached us.
          for (const photo of unconfirmed.values()) {
            if (job.replacementPhotoId || !photo.sourceSha256 || remoteCompleted > this.completedPhotos) {
              confirmFirst.add(photo.id);
            }
          }
        }
        // Native File records are lazy. Read byte-backed files only when one
        // of the two encoders is free, never all 50 buffers up front.
        const indexes = chunk.photos.filter(photo => photo.state !== 'finalized'
          && !confirmFirst.has(photo.id) && missing.get(photo.id)?.length !== 0).map(photo => photo.sourceIndex);
        const files = chunk.sourceStorage === 'bytes' || !indexes.length ? undefined
          : await this.options.journal.getFiles(importId, indexes);
        const result = await this.processChunk(chunk, files, encoder, uploadLimiter, signal, job, confirmFirst, missing);
        signal.throwIfAborted();
        if (result.errors > 0) {
          chunk.state = 'failed';
          chunk.updatedAt = this.now().toISOString();
          await this.options.journal.saveChunk(chunk);
          if (result.blockingError) throw result.blockingError;
          signal.throwIfAborted();
          await this.saveJobState(job, 'paused');
          signal.throwIfAborted();
          this.state = 'paused';
          this.processActive = false;
          this.emit();
          return;
        }

        chunk.state = 'finalized';
        chunk.updatedAt = this.now().toISOString();
        await this.options.journal.saveChunk(chunk);
        this.emit();
      }

      if (this.completedPhotos !== job.totalPhotos) throw new Error('The import journal changed.');
      await this.finish(job, 'completed', signal);
    } finally {
      encoder.dispose();
    }
  }

  private async processChunk(
    chunk: ImportJournalChunk,
    files: Map<number, File> | undefined,
    encoder: ImageEncoder,
    uploadLimiter: ConcurrencyLimiter,
    signal: AbortSignal,
    job: ImportJournalJob,
    confirmFirst: Set<string>,
    missing: Map<string, RecoverablePhoto['missingVariants']>,
  ): Promise<{ errors: number; blockingError?: ImportRequestError }> {
    const candidates = chunk.photos.filter((photo) => photo.state !== 'finalized');
    let blockingError: ImportRequestError | undefined;
    const results = await mapWithConcurrency(candidates, 2, async (photo) => {
      if (blockingError) return false;
      try {
        await this.waitForCheckpoint(signal);
        const needed = missing.get(photo.id);
        // A counter alone cannot confirm which photo succeeded. Only an
        // explicit incomplete response permits a transfer after this check.
        const confirm = confirmFirst.has(photo.id);
        let finalized = false;
        if (confirm) {
          try {
            await this.options.api.finalizePhoto(photo.id, signal);
            finalized = true;
          } catch (error) {
            if (!(error instanceof ImportRequestError && error.code === 'VARIANTS_INCOMPLETE')) throw error;
          }
        }
        if (!finalized && needed?.length !== 0) {
          const sources = files && !confirm ? files : await this.options.journal.getFiles(chunk.importId, [photo.sourceIndex]);
          signal.throwIfAborted();
          const file = sources.get(photo.sourceIndex);
          if (!file) throw new ImageProcessingError('CORRUPT_IMAGE', 'The source file is no longer available for resume.');
          const encoded = await encoder.encode(file);
          await this.waitForCheckpoint(signal);
          const originals = job.keepOriginals && (!needed || needed.includes('original')) ? [await originalVariant(file, photo)] : [];
          const uploads = await Promise.allSettled(
            [...encoded.variants, ...originals].filter(variant => !needed || needed.includes(variant.name)).map((variant) =>
              uploadLimiter.run(async () => {
                await this.waitForCheckpoint(signal);
                return this.options.api.uploadVariant(photo.id, variant, signal);
              }),
            ),
          );
          const failures = uploads.filter((result) => result.status === 'rejected');
          if (failures.length > 0) {
            const storageFailure = failures.map((failure) => failure.reason as unknown).find((reason) =>
              reason instanceof ImportRequestError && reason.code === 'STORAGE_QUOTA_EXCEEDED');
            const resourceFailure = failures.map((failure) => failure.reason as unknown).find((reason) =>
              reason instanceof ImportRequestError && reason.code === 'WORKER_RESOURCE_LIMIT');
            const d1QuotaFailure = failures.map((failure) => failure.reason as unknown).find((reason) =>
              reason instanceof ImportRequestError && reason.code === 'D1_DAILY_QUOTA_EXCEEDED');
            const firstFailure: unknown = failures[0]?.reason;
            throw storageFailure ?? d1QuotaFailure ?? resourceFailure ?? firstFailure;
          }
        }
        await this.waitForCheckpoint(signal);
        if (!finalized) await this.options.api.finalizePhoto(photo.id, signal);
        signal.throwIfAborted();
        if (photo.state === 'failed') this.failedPhotos = Math.max(0, this.failedPhotos - 1);
        photo.state = 'finalized';
        delete photo.errorCode;
        chunk.updatedAt = this.now().toISOString();
        await this.options.journal.saveChunk(chunk, photo.sourceIndex);
        signal.throwIfAborted();
        files?.delete(photo.sourceIndex);
        this.completedPhotos += 1;
        this.emit();
        return true;
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof ImportRequestError &&
          (error.code === 'STORAGE_QUOTA_EXCEEDED' || error.code === 'D1_DAILY_QUOTA_EXCEEDED' ||
            error.code === 'WORKER_RESOURCE_LIMIT')) blockingError ??= error;
        photo.errorCode = error instanceof ImportRequestError &&
          (error.code === 'STORAGE_QUOTA_EXCEEDED' || error.code === 'D1_DAILY_QUOTA_EXCEEDED' ||
            error.code === 'WORKER_RESOURCE_LIMIT')
          ? error.code : error instanceof ImageProcessingError ? error.code : 'UPLOAD_FAILED';
        if (photo.state !== 'failed') this.failedPhotos += 1;
        photo.state = 'failed';
        this.emit();
        return false;
      }
    });
    return { errors: results.filter((result) => !result).length, ...(blockingError ? { blockingError } : {}) };
  }

  private releaseWorkers(): void {
    for (const resolve of this.waiters) resolve();
    this.waiters.clear();
  }

  private async waitForCheckpoint(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    while (this.state === 'paused') {
      await new Promise<void>((resolve) => this.waiters.add(resolve));
      signal.throwIfAborted();
    }
  }

  private async requireJob(importId: string): Promise<ImportJournalJob> {
    const job = await this.options.journal.getJob(importId);
    if (!job) throw new Error('Import journal is missing.');
    return job;
  }

  private async saveJobState(job: ImportJournalJob, state: ImportJournalJob['state']): Promise<void> {
    await this.options.journal.saveJob({ ...job, state, updatedAt: this.now().toISOString() });
  }

  private snapshot(): ImportPipelineSnapshot {
    // Each completed photo commits with the removal of its source file; local counts make the UI responsive inside a chunk.
    const elapsedSeconds = this.startedAt ? (Date.now() - this.startedAt) / 1_000 : 0;
    const totalPhotos = this.totalPhotos;
    const processedPhotos = this.completedPhotos + this.failedPhotos;
    const etaSeconds =
      elapsedSeconds > 0 && processedPhotos > 0 && processedPhotos < totalPhotos
        ? Math.max(0, Math.round((elapsedSeconds / processedPhotos) * (totalPhotos - processedPhotos)))
        : undefined;
    return {
      ...(this.currentChunk === undefined ? {} : { currentChunk: this.currentChunk }),
      ...(this.activeImportId === undefined ? {} : { importId: this.activeImportId }),
      completedPhotos: this.completedPhotos,
      ...(etaSeconds === undefined ? {} : { etaSeconds }),
      failedPhotos: this.failedPhotos,
      state: this.state,
      totalPhotos,
    };
  }

  private emit(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }
}

function buildChunks(
  importId: string,
  files: (ValidatedImageFile & { sourceIndex: number; sourceSha256: string })[],
  now: string,
): ImportJournalChunk[] {
  const chunks: ImportJournalChunk[] = [];
  for (let start = 0; start < files.length; start += IMPORT_CHUNK_SIZE) {
    const photos: ImportJournalPhoto[] = files.slice(start, start + IMPORT_CHUNK_SIZE).map((file) => ({
      ...(file.capturedAt ? { capturedAt: file.capturedAt } : {}),
      contentType: file.contentType,
      filename: file.file.name || `photo-${file.sourceIndex + 1}`,
      height: file.height,
      id: crypto.randomUUID(),
      orientation: file.orientation,
      sourceIndex: file.sourceIndex,
      sortKey: String(file.sourceIndex).padStart(8, '0'),
      sourceSha256: file.sourceSha256,
      state: 'pending',
      width: file.width,
    }));
    chunks.push({
      importId,
      number: chunks.length,
      photos,
      state: 'pending',
      updatedAt: now,
    });
  }
  return chunks;
}
