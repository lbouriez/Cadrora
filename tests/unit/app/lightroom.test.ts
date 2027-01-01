import { lightroomFolder } from '../../../src/app/admin/lightroomFolder';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlobReader, TextWriter, ZipReader } from '@zip.js/zip.js';
import { currentChoices, lightroomManifest } from '../../../src/app/selection/lightroom';
import { lightroomPlugin } from '../../../src/app/selection/lightroomPlugin';

afterEach(() => vi.unstubAllGlobals());

describe('Lightroom Classic hand-off', () => {
  it('keeps exact file names and versions without exporting client notes or photo links', () => {
    const items = [{ filename: 'Zoé.№2, été.jpg', note: 'private', downloadUrl: 'https://example.org' }];
    expect(lightroomManifest('ecole-2026', 'v2', items, 'fr-CA'))
      .toBe('CADRORA/1\tfr\tecole-2026\tv2\t1\nZoé.№2, été.jpg\n');
    expect(lightroomManifest('test', 'retouch', items, 'en')).toContain('\ten\ttest\tretouch\t1\n');
  });
  it.each(['.', '..', '', 'x\ny', 'a/b.jpg', 'C:\\raw.jpg', 'x\tfile'])('rejects ambiguous manifest fields %j', filename => {
    expect(() => lightroomManifest('test', 'favorites', [{ filename }], 'en')).toThrow();
  });
  it('assembles a local plug-in with the manifest, menu command, matching code and instructions', async () => {
    const reader = new ZipReader(new BlobReader(await lightroomPlugin()), { useWebWorkers: false });
    const files = await reader.getEntries();
    expect(files.map(x => x.filename).sort()).toEqual(['Cadrora.lrplugin/Export.lua', 'Cadrora.lrplugin/Import.lua', 'Cadrora.lrplugin/Info.lua',
      'Cadrora.lrplugin/Selection.lua', 'Cadrora.lrplugin/TranslatedStrings_fr.txt', 'README.txt']);
    const match = files.find(x => x.filename.endsWith('Selection.lua'));
    if (!match || match.directory) throw new Error('Missing matcher');
    expect(await match.getData(new TextWriter())).toContain('CADRORA/1');
    await reader.close();
  });
  it('retrieves all pages and refuses stale counts or overlaps', async () => {
    const response = (id: string, nextOffset: number | null) => Response.json({ total: 2, nextOffset, photos: [{
      id, filename: id + '.jpg', eventId: 'g', revision: 1, thumbnailUrl: '/api/v1/admin/galleries/a',
      downloadUrl: '/api/v1/admin/galleries/b', pendingImportId: null, replaceable: true,
    }] });
    const fetcher = vi.fn().mockResolvedValueOnce(response('1', 1)).mockResolvedValueOnce(response('2', null));
    vi.stubGlobal('fetch', fetcher);
    const abort = new AbortController();
    const load = (count = 2) => currentChoices('g', 'favorites', count, abort.signal);
    expect(await load()).toEqual([{ filename: '1.jpg' }, { filename: '2.jpg' }]);
    expect(fetcher.mock.calls[1]?.[0]).toBe('/api/v1/admin/galleries/g/selections?offset=1&view=favorites');
    fetcher.mockResolvedValueOnce(response('1', 1)).mockResolvedValueOnce(response('1', null));
    await expect(load()).rejects.toThrow('Selection changed');
    fetcher.mockResolvedValueOnce(response('1', 1));
    await expect(load(1)).rejects.toThrow('Selection changed');
    abort.abort();
    await expect(load()).rejects.toThrow();
  });
});

describe('Lightroom JPEG folder', () => {
  const file = (name: string, path = 'Cadrora/' + name) => Object.assign(new File(['jpeg'], name, { type: 'image/jpeg' }), { webkitRelativePath: path });
  const index = (text: string) => Object.assign(file('Cadrora.txt'), { text: () => Promise.resolve(text) });
  const receipt = index('CADRORA-JPEG/1\t2\nA.jpg\nÉté.JPEG\n');
  it('matches only direct JPEGs in receipt order, accepting decomposed Mac filenames', async () => {
    const photos = [file('A.jpg'), file('Été.JPEG'.normalize('NFD'))];
    expect(await lightroomFolder([photos[1]!, receipt, photos[0]!])).toEqual({ name: 'Cadrora', photos });
  });
  it('blocks extra files, subfolders, duplicates, unrelated folders and broken exports', async () => {
    const a = file('A.jpg');
    const b = file('Été.JPEG');
    for (const files of [[a], [a, receipt], [a, b, file('extra.jpg'), receipt], [a, a, receipt],
      [file('A.jpg', 'Cadrora/sub/A.jpg'), b, receipt], [a,b,index('invalid')],
      [a, b, index('CADRORA-JPEG/1\t2\nA.jpg\nA.jpg\n')]]) {
      await expect(lightroomFolder(files)).rejects.toThrow();
    }
  });
});
