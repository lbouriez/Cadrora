import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { buildEnvironment } from '../release/buildEnvironment.mjs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { runWrangler } from '../release/target.mjs';
import { buildDemoFaceIndex } from './faceVectors.mjs';
import { seedParkGallery } from './parks.mjs';
import { parkCredentials, synchronizeParks } from './parkStorage.mjs';
import { seedPortfolioDemo } from './portfolioSeed.mjs';

const mediaDirectory = 'demo/seed/media';
const legacyCalibrationVectorIds = Array.from(
  { length: 10 },
  (_, index) => `demo-ai-face-search:0:demo-face-${String(index + 1).padStart(2, '0')}`,
);
const objectKeyByFile = new Map([
  ['public-dance-thumb.webp', 'demo/public/dance/1/thumb.webp'],
  ['public-dance-medium.webp', 'demo/public/dance/1/medium.webp'],
  ['public-dance-large.webp', 'demo/public/dance/1/large.webp'],
  ['public-ceremony-thumb.webp', 'demo/public/ceremony/1/thumb.webp'],
  ['public-ceremony-medium.webp', 'demo/public/ceremony/1/medium.webp'],
  ['public-ceremony-large.webp', 'demo/public/ceremony/1/large.webp'],
  ['public-preparation-thumb.webp', 'demo/public/preparation/1/thumb.webp'],
  ['public-preparation-medium.webp', 'demo/public/preparation/1/medium.webp'],
  ['public-preparation-large.webp', 'demo/public/preparation/1/large.webp'],
  ['public-toast-thumb.webp', 'demo/public/toast/1/thumb.webp'],
  ['public-toast-medium.webp', 'demo/public/toast/1/medium.webp'],
  ['public-toast-large.webp', 'demo/public/toast/1/large.webp'],
  ['public-sunset-thumb.webp', 'demo/public/sunset/1/thumb.webp'],
  ['public-sunset-medium.webp', 'demo/public/sunset/1/medium.webp'],
  ['public-sunset-large.webp', 'demo/public/sunset/1/large.webp'],
  ['private-family-thumb.webp', 'demo/private/family/1/thumb.webp'],
  ['private-family-medium.webp', 'demo/private/family/1/medium.webp'],
  ['private-family-large.webp', 'demo/private/family/1/large.webp'],
  ['private-newborn-thumb.webp', 'demo/private/newborn/1/thumb.webp'],
  ['private-newborn-medium.webp', 'demo/private/newborn/1/medium.webp'],
  ['private-newborn-large.webp', 'demo/private/newborn/1/large.webp'],
]);

/** Every published demo photo needs the thumb/small/medium URLs used by the public gallery UI. */
export function demoMediaUploads(files) {
  const selected = files.filter((file) => objectKeyByFile.has(file)).sort();
  if (selected.length !== objectKeyByFile.size) {
    throw new Error('Demo media is incomplete. Restore every tracked file under demo/seed/media.');
  }
  return selected.flatMap((file) => {
    const key = objectKeyByFile.get(file);
    if (!key) throw new Error(`Missing demo media key for ${file}.`);
    const uploads = [{ file, key }];
    if (file.endsWith('-medium.webp')) {
      // The seeded medium files are already 960 px wide, so they are also the
      // correct no-upscale small variant. R2 and D1 still need distinct keys.
      uploads.push({ file, key: key.replace(/\/medium\.webp$/u, '/small.webp') });
    }
    return uploads;
  });
}

for (let number = 1; number <= 19; number += 1) {
  const photo = String(number).padStart(2, '0');
  for (const variant of ['thumb', 'medium', 'large']) {
    objectKeyByFile.set(
      `ai-demo-${photo}-${variant}.webp`,
      `demo/ai-face-search/${photo}/1/${variant}.webp`,
    );
  }
}

function mediaBucketVariable(target) {
  return target.cloudflareEnv ? 'CADRORA_PREVIEW_MEDIA_BUCKET_NAME' : 'CADRORA_MEDIA_BUCKET_NAME';
}

function modelsBucketVariable(target) {
  return target.cloudflareEnv ? 'CADRORA_PREVIEW_MODELS_BUCKET_NAME' : 'CADRORA_MODELS_BUCKET_NAME';
}

function faceIndexName(target) {
  return target.cloudflareEnv ? 'cadrora-preview-face-index' : 'cadrora-face-index';
}

// Showcase uploads overwrite the same generated objects on every release.
// Retry only these idempotent writes; a transient provider error must not
// strand an otherwise healthy deployment halfway through its demo assets.
export async function putDemoObject(args, environment, put = runWrangler, pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      put(args, environment);
      return;
    } catch (error) {
      if (attempt === 3) throw error;
      process.stderr.write(`Demo R2 upload failed (attempt ${attempt}/3); retrying.\n`);
      await pause(attempt * 1500);
    }
  }
}

export async function seedFaceSearchDemo(target, configPath, environment = process.env) {
  const directory = '.artifacts/demo';
  const vectorFile = join(directory, 'ai-face-search-vectors.ndjson');
  const sqlFile = join(directory, 'ai-face-search-records.sql');
  const generated = await buildDemoFaceIndex({
    mediaDirectory,
    modelDirectory: '.artifacts/models',
    portraitDirectory: 'public/demo/face-search',
  });
  await mkdir(directory, { recursive: true });
  await writeFile(vectorFile, generated.vectors, 'utf8');
  await writeFile(sqlFile, generated.sql, 'utf8');
  const summary = Object.entries(generated.portraitMatches)
    .map(([name, matches]) => `${name}: ${matches.length} matches, best ${matches[0].score.toFixed(3)}`)
    .join('; ');
  const skipped = generated.photosWithoutFaces.length > 0
    ? `; no clear face in ${generated.photosWithoutFaces.join(', ')}`
    : '';
  process.stdout.write(`Generated ${generated.faceCount} fictional demo face embeddings (${summary}; ${generated.negativeControlCount} distinct-face negative controls verified${skipped}).\n`);
  // Remove the non-biometric vectors used by showcase releases before real
  // gallery-derived embeddings were available. Missing IDs are harmless, so
  // this remains safe and idempotent for fresh deployments and redeployments.
  runWrangler([
    'vectorize', 'delete-vectors', faceIndexName(target), '--ids', ...legacyCalibrationVectorIds,
  ], environment);
  runWrangler(['vectorize', 'upsert', faceIndexName(target), '--file', vectorFile], environment);
  runWrangler([
    'd1', 'execute', 'DB', '--remote', '--file', sqlFile,
    '--config', configPath, ...target.migrationArgs,
  ], environment);
}

export async function prepareDemoModels(target, configPath, environment = process.env) {
  if (environment.CADRORA_SEED_DEMO?.trim().toLowerCase() !== 'true') return;
  const bucketVariable = modelsBucketVariable(target);
  const bucketName = environment[bucketVariable]?.trim();
  if (!bucketName) throw new Error(`Face-search demo seeding requires ${bucketVariable}.`);
  const download = spawnSync(process.execPath, ['scripts/models/download.mjs'], { env: buildEnvironment(environment), stdio: 'inherit' });
  if (download.error || download.status !== 0) throw download.error ?? new Error('Face-model download failed.');
  for (const filename of ['face_detection_yunet_2023mar.onnx', 'face_recognition_sface_2021dec.onnx']) {
    await putDemoObject([
      'r2', 'object', 'put', `${bucketName}/models/v1/${filename}`,
      '--file', join('.artifacts/models', filename),
      '--content-type', 'application/octet-stream',
      '--force',
      '--remote', '--config', configPath, ...target.migrationArgs,
    ], environment);
  }
}

export async function seedDemoContent(target, configPath, environment = process.env) {
  if (environment.CADRORA_SEED_DEMO?.trim().toLowerCase() !== 'true') return;
  const bucketVariable = mediaBucketVariable(target);
  const bucketName = environment[bucketVariable]?.trim();
  if (!bucketName) throw new Error(`Demo seeding requires ${bucketVariable}.`);

  const uploads = demoMediaUploads(await readdir(mediaDirectory));
  process.stdout.write(`Uploading ${uploads.length} generated demo variants to the private media bucket.\n`);
  for (const { file, key } of uploads) {
    await putDemoObject([
      'r2', 'object', 'put', `${bucketName}/${key}`,
      '--file', join(mediaDirectory, file),
      '--content-type', 'image/webp',
      '--force',
      '--remote', '--config', configPath,
      ...target.migrationArgs,
    ], environment);
  }

  process.stdout.write('Uploading five separate AI-gallery download variants.\n');
  // The first five AI-gallery photos demonstrate the download control. These
  // are separate private R2 objects, backed by the checked-in large WebP bytes.
  for (let number = 1; number <= 5; number += 1) {
    const photo = String(number).padStart(2, '0');
    await putDemoObject([
      'r2', 'object', 'put', `${bucketName}/demo/ai-face-search/${photo}/1/download.webp`,
      '--file', join(mediaDirectory, `ai-demo-${photo}-large.webp`),
      '--content-type', 'image/webp',
      '--force',
      '--remote', '--config', configPath,
      ...target.migrationArgs,
    ], environment);
  }

  process.stdout.write(`Applying idempotent demo records to ${target.label} D1.\n`);
  runWrangler([
    'd1', 'execute', 'DB', '--remote', '--file', 'demo/seed/demo.sql',
    '--config', configPath, ...target.migrationArgs,
  ], environment);
  await seedPortfolioDemo({ bucketName, configPath, environment, target, upload: putDemoObject });
  await seedFaceSearchDemo(target, configPath, environment);
  const configArgs = ['--config', configPath, ...target.migrationArgs];
  await seedParkGallery({
    execute: args => runWrangler(['d1', 'execute', 'DB', '--remote', ...configArgs, ...args], environment),
    synchronize: (catalog, variants) => synchronizeParks(parkCredentials(environment, configArgs), bucketName, catalog, variants),
  });
}
