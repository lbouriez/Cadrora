import { sniffImageType } from '../../browser/images';

const indexName = 'Cadrora.txt';
const limit = 10_000;

// Accept only the completed export's direct children. Neither the receipt
// nor any files outside the reviewed list enter the ordinary import queue.
export async function lightroomFolder(files: readonly File[]) {
  const index = files.find(file => file.name === indexName);
  if (!index || index.size > 4_194_304 || !files.length || files.length > limit + 1) throw new Error('Missing receipt');
  const folder = index.webkitRelativePath.split('/');
  if (folder.length !== 2 || !folder[0] || folder[1] !== indexName) throw new Error('Invalid folder');
  const receipt = new TextDecoder('utf-8', { fatal: true }).decode(await index.arrayBuffer());
  const lines = receipt.replaceAll('\r\n', '\n').split('\n');
  const header = /^CADRORA-JPEG\/1\t([1-9]\d{0,4})$/u.exec(lines.shift() ?? '');
  if (!header || Number(header[1]) !== files.length - 1 || lines.pop() !== '' || lines.length !== files.length - 1) {
    throw new Error('Incomplete export');
  }
  const stems = new Set<string>();
  const byName = new Map<string, File>();
  for (const file of files) {
    if (file.webkitRelativePath !== folder[0] + '/' + file.name) throw new Error('Nested file');
    if (file === index) continue;
    const name = file.name.normalize('NFC');
    const stem = name.slice(0, name.lastIndexOf('.')).replace(/[A-Z]/gu, letter => letter.toLowerCase());
    if (!/^.+\.jpe?g$/iu.test(name) || /[\p{Cc}/\\]/u.test(name) || file.name.length > 512 ||
        !file.size || (file.type && file.type !== 'image/jpeg') || stems.has(stem)) throw new Error('Invalid JPEG');
    stems.add(stem);
    byName.set(name, file);
  }
  const photos = lines.map(line => {
    const key = line.normalize('NFC');
    const file = byName.get(key);
    if (!file) throw new Error('Unexpected file');
    byName.delete(key);
    return file;
  });
  // The general import pipeline also accepts PNG and WebP. A renamed file
  // must not enter this JPEG-only batch, even if its reported MIME agrees.
  for (let i = 0; i < photos.length; i += 8) {
    await Promise.all(photos.slice(i, i + 8).map(async photo => {
      const bytes = new Uint8Array(await photo.slice(0, 3).arrayBuffer());
      if (sniffImageType(bytes) !== 'image/jpeg') throw new Error('Invalid JPEG signature');
    }));
  }
  return { name: folder[0], photos };
}
