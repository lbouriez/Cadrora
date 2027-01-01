const indexName = 'Cadrora.txt';
const limit = 10_000;

// Accept only the completed export's direct children. Neither the receipt
// nor any files outside the reviewed list enter the ordinary import queue.
export async function lightroomFolder(files: readonly File[]) {
  const index = files.find(file => file.name === indexName);
  if (!index || index.size > 4_194_304 || !files.length || files.length > limit + 1) throw new Error('Missing receipt');
  const folder = index.webkitRelativePath.split('/');
  if (folder.length !== 2 || !folder[0] || folder[1] !== indexName) throw new Error('Invalid folder');
  const lines = (await index.text()).replaceAll('\r\n', '\n').split('\n');
  const header = /^CADRORA-JPEG\/1\t([1-9]\d{0,4})$/u.exec(lines.shift() ?? '');
  if (!header || Number(header[1]) !== files.length - 1 || lines.pop() !== '' || lines.length !== files.length - 1) {
    throw new Error('Incomplete export');
  }
  const byName = new Map<string, File>();
  for (const file of files) {
    if (file.webkitRelativePath !== folder[0] + '/' + file.name) throw new Error('Nested file');
    if (file === index) continue;
    const name = file.name.normalize('NFC');
    if (!/^.+\.jpe?g$/iu.test(name) || /[\p{Cc}/\\]/u.test(name) || name.length > 512 ||
        !file.size || (file.type && file.type !== 'image/jpeg') || byName.has(name)) throw new Error('Invalid JPEG');
    byName.set(name, file);
  }
  const photos = lines.map(line => {
    const key = line.normalize('NFC');
    const file = byName.get(key);
    if (!file) throw new Error('Unexpected file');
    byName.delete(key);
    return file;
  });
  return { name: folder[0], photos };
}
