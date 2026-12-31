// Operator-managed, disposable delivery task. No remote bindings or real sign-in.
import { mkdir, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { openPilotGuests } from '../../tests/integration/pilotGuests.mjs';
import { buildStudio, openStudio } from '../../tests/integration/studio.mjs';

// Distinct colours, sun positions and numbers let participants recognise each
// picture in a thumbnail or in the studio's list, without using client photos.
function example(index) {
  const sky = ['#d98a69', '#7ba7b4', '#af82a3', '#9aac7a', '#d2a556'][index];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1600">
    <rect width="2400" height="1600" fill="${sky}"/>
    <circle cx="${index ? 175 + 400 * index : 1200}" cy="410" r="200" fill="#fff1ca"/>
    <path d="M0 1250 L800 520 L1300 970 L1950 650 L2400 1150 V1600 H0" fill="#274956"/>
    <path d="M0 1030 Q900 1470 2400 950 V1600 H0" fill="#102b38"/>
    <text x="1200" y="1390" font-family="sans-serif" text-anchor="middle"
      font-size="230" fill="white">${index || ''}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg().toBuffer();
}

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
  const batches = fr ? ['01-Accueil', '02-Galerie', '03-Ajout'] : ['01-Home', '02-Gallery', '03-Addition'];
  const folders = batches.map((name) => join(directory, name));
  const files = [];
  let studio;
  try {
    for (const folder of folders) await mkdir(folder);
    for (let i = 0; i <= 4; i++) {
      const folder = folders[i === 0 ? 0 : i === 4 ? 2 : 1];
      const path = join(folder, i ? 'Photo-' + i + '.jpg' : fr ? 'Accueil.jpg' : 'Home.jpg');
      await writeFile(path, await example(i), { flag: 'wx' });
      files.push(path);
    }
    studio = await openStudio({ headless: Boolean(values.check) });
    const owner = await studio.login(values.lang);
    await openPilotGuests(studio, owner, values.lang);
    const start = await studio.db.prepare('SELECT COUNT(*) AS total FROM events').first();
    if (start.total !== 0 || (await studio.bucket.list()).objects.length !== 0) throw new Error('isolation');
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
        const result = images.length === 5 && images.every((image) => image.width === 2400 && image.height === 1600);
        for (const image of images) image.close();
        return result;
      });
      if (!valid || studio.errors.length) throw new Error('fixtures');
      console.log(fr
        ? 'Le stockage est vide, les cinq images sont lisibles et les trois sessions sont isolées.'
        : 'Checked empty storage, five decodable images and three isolated sessions.');
    } else {
      console.log(fr
        ? 'Espace local ' + values.slot + '. Une administration connectée et deux fenêtres clientes indépendantes.'
        : 'Local workspace ' + values.slot + '. One signed-in owner and two independent guest windows.');
      console.log(directory);
      console.log(fr
        ? 'Utilisez les images fournies (accueil, trois photos, puis une), studio@example.test et un mot de passe fictif. Gardez le lien sur ce poste.'
        : 'Use the supplied images (home, three photos, then one), studio@example.test and a made-up password. Keep the link on this computer.');
      console.log(fr
        ? 'Vérifiez que la galerie est hors annuaire et que les photos restent bloquées avec un mot de passe erroné.'
        : 'Check that the gallery is unlisted and that an incorrect password leaves the photos locked.');
      console.log(fr
        ? 'Déverrouillez les deux sessions clientes. Vérifiez le lien, une vignette et le téléchargement dans chacune avant et après le retrait, sans cache.'
        : 'Unlock both guest sessions. Check the link, a thumbnail and the download in each before and after withdrawal, bypassing the cache.');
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
        console.log(fr
          ? 'Appuyez sur Entrée pour fermer les trois fenêtres. Arrêtez immédiatement au moindre défaut de confidentialité.'
          : 'Press Enter to close all three windows. Stop immediately if any privacy issue arises.');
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
      for (const file of files) await unlink(file).catch((error) => { if (error.code !== 'ENOENT') throw error; });
      for (const folder of [...folders, directory]) await rmdir(folder).catch((error) => {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY') throw error;
      });
    }
  }
}
