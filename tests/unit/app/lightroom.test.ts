import { lightroomFolder } from '../../../src/app/admin/lightroomFolder';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlobReader, TextWriter, ZipReader } from '@zip.js/zip.js';
import { currentChoices, lightroomManifest, SnapshotUnavailable } from '../../../src/app/selection/lightroom';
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
    for (const [name, marker] of [['Info.lua', 'BETA'], ['TranslatedStrings_fr.txt', 'BÊTA'], ['README.txt', 'BÊTA']] as const) {
      const file = files.find(entry => entry.filename.endsWith(name));
      if (!file || file.directory) throw new Error('Missing ' + name);
      expect(await file.getData(new TextWriter(), { checkSignature: true })).toContain(marker);
    }
    await reader.close();
  });
  it('reads a complete snapshot once, checking identity, view and count', async () => {
    const names = Array.from({ length: 60 }, (_, i) => i + '.jpg');
    const snapshot = { eventId: 'g', slug: 'family', view: 'favorites', names };
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(snapshot));
    vi.stubGlobal('fetch', fetcher);
    const abort = new AbortController();
    const load = () => currentChoices('g', 'family', 'favorites', 60, abort.signal);
    expect(await load()).toEqual(names.map(filename => ({ filename })));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe('/api/v1/admin/galleries/g/selections/lightroom?view=favorites');
    for (const change of [{ eventId: 'G' }, { slug: 'other' }, { view: 'retouch' }, { names: names.slice(1) }]) {
      fetcher.mockResolvedValueOnce(Response.json({ ...snapshot, ...change }));
      await expect(load()).rejects.toThrow('Selection changed');
    }
    fetcher.mockResolvedValueOnce(Response.json({ ...snapshot, names: ['bad/path.jpg'] }));
    await expect(load()).rejects.toThrow();
    abort.abort();
    await expect(load()).rejects.toThrow();
  });

  it('never falls back to pages when the server is older or access is withdrawn', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    for (const status of [200, 401, 403, 404]) {
      fetcher.mockResolvedValueOnce(new Response('Unavailable', { status }));
      await expect(currentChoices('g', 'family', 'retouch', 1, new AbortController().signal)).rejects.toThrow(SnapshotUnavailable);
    }
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
});

describe('Lightroom JPEG folder', () => {
  const file = (name: string, path = 'Cadrora/' + name) => Object.assign(new File([new Uint8Array([0xff, 0xd8, 0xff])], name, { type: 'image/jpeg' }), { webkitRelativePath: path });
  const index = (text: string) => Object.assign(new File([text], 'Cadrora.txt'), { webkitRelativePath: 'Cadrora/Cadrora.txt' });
  const receipt = index('CADRORA-JPEG/1\t2\nA.jpg\nÉté.JPEG\n');
  it('matches only direct JPEGs in receipt order, accepting decomposed Mac filenames', async () => {
    const photos = [file('A.jpg'), file('Été.JPEG'.normalize('NFD'))];
    expect(await lightroomFolder([photos[1]!, receipt, photos[0]!])).toEqual({ name: 'Cadrora', photos });
  });
  it('blocks extra files, subfolders, duplicates, unrelated folders and broken exports', async () => {
    const a = file('A.jpg');
    const b = file('Été.JPEG');
    const fake = Object.assign(new File(['not jpeg'], 'A.jpg', { type: 'image/jpeg' }), { webkitRelativePath: 'Cadrora/A.jpg' });
    for (const files of [[fake, b, receipt], [a, file('a.JPEG'), index('CADRORA-JPEG/1\t2\nA.jpg\na.JPEG\n')], [a], [a, receipt], [a, b, file('extra.jpg'), receipt], [a, a, receipt],
      [file('A.jpg', 'Cadrora/sub/A.jpg'), b, receipt], [a,b,index('invalid')],
      [a, b, index('CADRORA-JPEG/1\t2\nA.jpg\nA.jpg\n')]]) {
      await expect(lightroomFolder(files)).rejects.toThrow();
    }
  });
});
