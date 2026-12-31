import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { ArchiveError, assertArchive, dataHash, digest, readSnapshot, referencedObjects, validateData } from './data.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const schema = z.object({
  format: z.literal('cadrora-studio-1'),
  createdAt: z.iso.datetime(),
  profile: z.string().regex(/^[a-z0-9-]+$/u),
  databaseSha256: z.string().regex(/^[0-9a-f]{64}$/u),
  objects: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
}).strict();

function inside(parent, entry) {
  const diff = relative(parent, entry);
  return diff !== '..' && !diff.startsWith('../') && !diff.startsWith('..\\') && !isAbsolute(diff);
}

export async function privateDestination(path) {
  const output = resolve(path);
  const parent = await realpath(dirname(output));
  const project = await realpath(root);
  assertArchive(!inside(project, parent) || inside(join(project, '.artifacts'), parent),
    'Use a new directory outside the source tree or in .artifacts, on encrypted storage.');
  assertArchive(parent === dirname(output), 'The destination parent must be a real directory without symbolic links.');
  try {
    await mkdir(output, { mode: 0o700 });
  } catch {
    throw new ArchiveError('Cannot create a private destination. Choose a fresh name in an existing directory.');
  }
  return output;
}

export const objectPath = (path, entry) => join(path, 'objects', digest(entry.storage_key) + '.bin');

async function regular(path, limit) {
  const details = await lstat(path);
  assertArchive(details.isFile() && !details.isSymbolicLink() && details.size <= limit, 'Unexpected archive file.');
  return details.size;
}

async function checkBytes(stream, entry, destination) {
  const hash = createHash('sha256');
  let length = 0;
  async function* count(source) {
    for await (const chunk of source) {
      length += chunk.byteLength;
      assertArchive(length <= entry.byte_size, 'Unexpected object length.');
      hash.update(chunk);
      yield chunk;
    }
  }
  if (destination) {
    await pipeline(stream, count, createWriteStream(destination, { flags: 'wx', mode: 0o600 }));
  } else {
    for await (const chunk of count(stream)) void chunk;
  }
  assertArchive(length === entry.byte_size && hash.digest('hex') === entry.checksum_sha256,
    'Object size or checksum mismatch. Do not use this copy.');
}

export async function createArchive(source, destination, profile, progress = () => {}) {
  const data = await readSnapshot(source);
  const snapshot = validateData(data);
  const objects = referencedObjects(snapshot);
  const dir = await privateDestination(destination);
  await mkdir(join(dir, 'objects'), { mode: 0o700 });
  for (const [i, entry] of objects.entries()) {
    await checkBytes(await source.object(entry.storage_key), entry, objectPath(dir, entry));
    progress(i + 1, objects.length);
  }
  await source.recheck?.();
  assertArchive(dataHash(data) === dataHash(await readSnapshot(source)),
    'Studio data changed during the copy. Repeat when idle using a new directory.');
  const payload = JSON.stringify(snapshot);
  const manifest = schema.parse({
    format: 'cadrora-studio-1', profile, createdAt: new Date().toISOString(),
    databaseSha256: digest(payload), objects: objects.length,
    bytes: objects.reduce((sum, entry) => sum + entry.byte_size, 0),
  });
  // A partial folder never receives a completion manifest.
  const options = { mode: 0o600, flag: 'wx' };
  await writeFile(join(dir, 'studio.json'), payload, options);
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', options);
  return manifest;
}

export async function verifyArchive(directory, options = {}) {
  const dir = resolve(directory);
  assertArchive(await realpath(dir) === dir && await realpath(join(dir, 'objects')) === join(dir, 'objects'),
    'Archive directories cannot be symbolic links.');
  const manifestPath = join(dir, 'manifest.json');
  await regular(manifestPath, 4096);
  const manifest = schema.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
  const file = join(dir, 'studio.json');
  await regular(file, 256 * 1024 * 1024);
  const bytes = await readFile(file);
  assertArchive(digest(bytes) === manifest.databaseSha256, 'Studio data checksum mismatch.');
  const data = validateData(JSON.parse(bytes.toString('utf8')), options);
  const objects = referencedObjects(data);
  const names = await readdir(join(dir, 'objects'));
  assertArchive(objects.length === manifest.objects && objects.length === names.length &&
    objects.reduce((sum, item) => sum + item.byte_size, 0) === manifest.bytes, 'The object inventory is inconsistent.');
  for (const item of objects) {
    const path = objectPath(dir, item);
    await regular(path, item.byte_size);
    await checkBytes(createReadStream(path), item);
  }
  return { data, objects, manifest };
}

export async function verifyRestoredMedia(source, objects) {
  for (const object of objects) await checkBytes(await source.object(object.storage_key), object);
}
