// Operator-managed, disposable delivery task. No remote bindings or real sign-in.
import { copyFile, mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { buildStudio, openStudio, request } from '../../tests/integration/studio.mjs';

const { values } = parseArgs({ options: {
  slot: { type: 'string' }, lang: { type: 'string', default: 'fr' },
  built: { type: 'boolean' }, check: { type: 'boolean' },
} });
const fr = values.lang === 'fr';
if (!/^[A-E]$/u.test(values.slot ?? '') || !['fr', 'en'].includes(values.lang) || (!values.check && !process.stdin.isTTY)) {
  console.error('npm run pilot:local -- --slot A --lang fr     (A–E, fr/en)');
  process.exitCode = 1;
} else {
  buildStudio();
  const directory = await mkdtemp(join(tmpdir(), 'cadrora-' + values.slot + '-'));
  const examples = ['demo-hero', 'demo-ai-cover'];
  const copies = examples.map((_, i) => join(directory, 'Photo-' + (i + 1) + '.webp'));
  let studio;
  try {
    const files = await Promise.all(examples.map(async (name, i) => {
      const target = copies[i];
      await copyFile('public/brand/' + name + '.webp', target);
      return target;
    }));
    studio = await openStudio({ headless: Boolean(values.check) });
    const owner = await studio.login(values.lang);
    const guest = await studio.newPage(390, 844, fr ? 'fr-FR' : 'en-US');
    await guest.addInitScript((lang) => localStorage.setItem('cadrora-language', lang), values.lang);
    await guest.goto('/');
    const start = await studio.db.prepare('SELECT COUNT(*) AS total FROM events').first();
    if (start.total !== 0 || (await studio.bucket.list()).objects.length !== 0 ||
      (await request(guest, '/api/v1/admin/session')).status !== 401 ||
      (await request(owner, '/api/v1/admin/session')).status !== 200) throw new Error('isolation');
    await owner.bringToFront();
    if (values.check) {
      // Check real fixture decoding and guest isolation without measuring a person.
      const picker = await owner.evaluateHandle(() => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        return input;
      });
      await picker.setInputFiles(files);
      const valid = await picker.evaluate(async (el) => {
        const images = await Promise.all(Array.from(el.files, (file) => createImageBitmap(file)));
        const result = images.length === 2 && images.every((image) => image.width > 0 && image.height > 0);
        for (const image of images) image.close();
        return result;
      });
      if (!valid || studio.errors.length) throw new Error('fixtures');
      console.log('Local rehearsal ready. Empty bindings, two decodable images and independent browser sessions checked.');
    } else {
      console.log(fr
        ? 'Espace local ' + values.slot + '. Deux fenêtres séparées, studio et visiteur. Photos fictives uniquement.'
        : 'Local workspace ' + values.slot + '. Separate owner and guest windows. Use fictional material only.');
      console.log(directory);
      const terminal = createInterface({ input: process.stdin, output: process.stdout });
      await new Promise((finished) => {
        const stop = () => terminal.close();
        terminal.once('line', stop);
        terminal.once('SIGINT', stop);
        process.once('SIGTERM', stop);
        terminal.once('close', () => {
          process.off('SIGTERM', stop);
          finished();
        });
        console.log(fr ? 'Entrée pour terminer et fermer les deux fenêtres.' : 'Press Enter to finish and close both windows.');
      });
    }
  } catch {
    console.error(fr
      ? 'Session interrompue. Vérifiez les dépendances, Chromium et la version Studio. Recommencez avec un espace vide.'
      : 'Session interrupted. Check dependencies, Chromium and the Studio build. Restart in a fresh workspace.');
    process.exitCode = 1;
  } finally {
    try { await studio?.close(); } finally {
      // Never delete other files a participant might have put beside the examples.
      for (const file of copies) await unlink(file).catch((error) => { if (error.code !== 'ENOENT') throw error; });
      await rmdir(directory).catch((error) => { if (error.code !== 'ENOTEMPTY') throw error; });
    }
  }
}
