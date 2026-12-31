import { ApiException } from '../../shared/errors/ApiError';
import {
  parseDeletePortfolioMediaPayload, parseDeleteReplacedMediaPayload, parseDeleteServiceMediaPayload,
} from '../repositories/maintenanceRepository';
import { putVerifiedImage, type VerifiedImageUpload } from './imageUpload';
import { effectiveQuotaLimits, quotaCeilings, storedMediaBytes } from './quotas';

// A reservation follows the R2 key, even when a replacement moves that key
// to a different photo. All three variant tables have a unique index on it.
const referenced = `EXISTS (SELECT 1 FROM photo_variants WHERE storage_key = ?1)
  OR EXISTS (SELECT 1 FROM site_service_variants WHERE storage_key = ?1)
  OR EXISTS (SELECT 1 FROM portfolio_variants WHERE storage_key = ?1)`;

const effectiveLimit = `MIN(?4, COALESCE((SELECT owner_storage_limit_bytes FROM site_settings WHERE id = 1), ?4))`;
const available = `(SELECT ${effectiveLimit} - value FROM usage_counters WHERE key = 'storage_bytes'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1))`;

type MediaWrite = 'stored' | 'conflict' | 'full';

/**
 * Reserve before touching R2. Matching simultaneous attempts share one key's
 * cost, but each must release its writer on a failed PUT. The first D1 commit
 * consumes the lease for all of them. A lost acknowledgement is safe to retry.
 *
 * The caller's INSERT must include WHERE changes() = 1: only the transaction
 * that consumed the current lease may record a new variant.
 */
export async function writeMediaVariant(
  env: CloudflareBindings, request: Request, key: string, input: VerifiedImageUpload, insert: D1PreparedStatement,
): Promise<MediaWrite> {
  const db = env.DB;
  const ceiling = quotaCeilings(env).storageLimitBytes;
  const lease = await db.prepare(
    `INSERT INTO media_upload_reservations (storage_key, token, byte_size, writers, cleaning, expires_at)
     SELECT ?1, ?2, ?3, 1, 0, unixepoch() + 900
     WHERE NOT (${referenced})
       AND ?3 + (SELECT COALESCE(SUM(byte_size), 0) FROM media_upload_reservations
                 WHERE expires_at > unixepoch() AND cleaning = 0 AND storage_key <> ?1) <= ${available}
     ON CONFLICT(storage_key) DO UPDATE SET
       writers = CASE WHEN expires_at <= unixepoch() THEN 1 ELSE writers + 1 END,
       token = CASE WHEN expires_at <= unixepoch() THEN excluded.token ELSE token END,
       byte_size = excluded.byte_size, expires_at = excluded.expires_at
     WHERE cleaning = 0 AND (byte_size = excluded.byte_size OR expires_at <= unixepoch())
     RETURNING token`,
  ).bind(key, crypto.randomUUID(), input.byteSize, ceiling).first<{ token: string }>();
  if (!lease) {
    // Preserve the existing configuration errors for missing accounting data.
    await storedMediaBytes(db);
    await effectiveQuotaLimits(env);
    const row = await db.prepare(
      'SELECT cleaning, byte_size FROM media_upload_reservations WHERE storage_key = ?',
    ).bind(key).first<{ cleaning: number; byte_size: number }>();
    if (row?.cleaning) throw new ApiException('VARIANT_SAVE_FAILED', 'errors.variantSaveFailed', 503);
    if (row && row.byte_size !== input.byteSize) return 'conflict';
    return 'full';
  }

  try {
    await putVerifiedImage(env.MEDIA_BUCKET, request, key, input, 'create');
  } catch (error) {
    // An R2 exception can mean the bytes arrived but the response did not.
    // Leave the key discoverable for reconciliation, without charging it.
    await releaseWriter(db, key, lease.token);
    throw error;
  }

  const [consumed, written] = await db.batch([
    db.prepare(
      `UPDATE media_upload_reservations SET writers = 0, expires_at = 0
       WHERE storage_key = ?1 AND token = ?2 AND cleaning = 0 AND expires_at > unixepoch()
         AND byte_size = ?3 AND ?3 <= ${available}`,
    ).bind(key, lease.token, input.byteSize, ceiling),
    insert,
    // If the insert lost a race, keep the expired key for the scheduler
    // even if this Worker stops before attempting immediate cleanup.
    db.prepare(
      'DELETE FROM media_upload_reservations WHERE storage_key = ? AND token = ? AND changes() = 1',
    ).bind(key, lease.token),
  ]);
  if (written?.meta.changes) return 'stored';

  // A cancellation, a quota reduction or a competing encoding may win while
  // the bytes stream. Another successful writer may already own the same key.
  await releaseWriter(db, key, lease.token);
  await cleanUnusedKey(env, key);
  return consumed?.meta.changes ? 'conflict' : 'full';
}

async function releaseWriter(db: D1Database, key: string, token: string) {
  await db.prepare(
    `UPDATE media_upload_reservations SET writers = writers - 1,
       expires_at = CASE WHEN writers = 1 THEN 0 ELSE expires_at END
     WHERE storage_key = ? AND token = ? AND writers > 0`,
  ).bind(key, token).run();
}

// The ordinary media cleanup outbox owns retries after a provider failure.
// Keep its key fenced until the same job acknowledges the deletion in D1.
function cleanupJob(key: string) {
  const parts = key.split('/');
  const storageKeys = [key];
  if (parts[0] === 'events') {
    return { kind: 'delete_replaced_media', payload: parseDeleteReplacedMediaPayload({
      eventId: parts[1], photoId: parts[3], revision: Number(parts[4]), storageKeys,
    }) };
  }
  if (parts[1] === 'services') {
    return { kind: 'delete_service_media', payload: parseDeleteServiceMediaPayload({
      serviceId: parts[2], revision: Number(parts[3]), storageKeys,
    }) };
  }
  return { kind: 'delete_portfolio_media', payload: parseDeletePortfolioMediaPayload({ photoId: parts[2], storageKeys }) };
}

const unclaimed = `expires_at <= unixepoch() AND NOT EXISTS (
  SELECT 1 FROM maintenance_jobs WHERE id = media_upload_reservations.token
)`;

// Fence a retry for the entire provider delete, not just the reference read.
// The claim itself is durable if the isolate stops or R2 is unavailable.
async function cleanUnusedKey(env: CloudflareBindings, key: string) {
  const token = crypto.randomUUID();
  const claim = await env.DB.prepare(
    `INSERT INTO media_upload_reservations (storage_key, token, byte_size, writers, cleaning, expires_at)
     SELECT ?1, ?2, 0, 0, 1, unixepoch() + 900 WHERE NOT (${referenced})
     ON CONFLICT(storage_key) DO UPDATE SET
       token = excluded.token, byte_size = 0, writers = 0, cleaning = 1, expires_at = excluded.expires_at
     WHERE ${unclaimed}`,
  ).bind(key, token).run();
  if (!claim.meta.changes) {
    await env.DB.prepare(
      `DELETE FROM media_upload_reservations WHERE storage_key = ?1 AND expires_at <= unixepoch() AND (${referenced})`,
    ).bind(key).run();
    return;
  }
  const job = cleanupJob(key);
  try {
    await env.MEDIA_BUCKET.delete(key);
  } catch {
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO maintenance_jobs
         (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
       SELECT ?1, ?2, 'pending', ?3, 'upload-cleanup:' || ?1, 0, ?4, ?4, ?4
       WHERE EXISTS (SELECT 1 FROM media_upload_reservations WHERE storage_key = ?5 AND token = ?1 AND cleaning = 1)`,
    ).bind(token, job.kind, JSON.stringify(job.payload), now, key).run();
    return;
  }
  await env.DB.prepare('DELETE FROM media_upload_reservations WHERE storage_key = ? AND token = ?').bind(key, token).run();
}

export async function reconcileMediaUploads(env: CloudflareBindings) {
  const expired = await env.DB.prepare(
    `SELECT storage_key FROM media_upload_reservations WHERE ${unclaimed} ORDER BY expires_at LIMIT 5`,
  ).all<{ storage_key: string }>();
  for (const row of expired.results) await cleanUnusedKey(env, row.storage_key);
}

type CatalogVariant = {
  checksum_sha256: string; byte_size: number; content_type: string; width: number; height: number;
};

export async function writeCatalogVariant(
  env: CloudflareBindings, request: Request, key: string, input: VerifiedImageUpload & { width: number; height: number },
  lookup: D1PreparedStatement, insert: D1PreparedStatement, missingCode: 'SERVICE_NOT_FOUND' | 'PORTFOLIO_ITEM_NOT_FOUND',
) {
  const replay = async () => {
    const existing = await lookup.first<CatalogVariant>();
    if (!existing) return false;
    if (existing.checksum_sha256 !== input.checksumSha256 || existing.byte_size !== input.byteSize ||
        existing.content_type !== input.contentType || existing.width !== input.width || existing.height !== input.height) {
      throw new ApiException('VARIANT_CONFLICT', 'errors.invalidVariantMedia', 409);
    }
    return true;
  };
  if (await replay()) return;
  const result = await writeMediaVariant(env, request, key, input, insert);
  if (result === 'stored' || await replay()) return;
  if (result === 'full') throw new ApiException('STORAGE_QUOTA_EXCEEDED', 'errors.storageQuotaExceeded', 413);
  throw new ApiException(missingCode, 'errors.routeNotFound', 409);
}
