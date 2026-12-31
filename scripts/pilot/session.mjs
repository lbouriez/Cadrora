// Operator-managed, disposable delivery task. No remote bindings or real sign-in.
import { mkdir, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { pilotPhoto } from './photos.mjs';
import { publishHomePhoto } from '../../tests/integration/branding.mjs';
import { openPilotGuests } from '../../tests/integration/pilotGuests.mjs';
import { buildStudio, openStudio } from '../../tests/integration/studio.mjs';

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
      await writeFile(path, await pilotPhoto(i), { flag: 'wx' });
      files.push(path);
    }
    studio = await openStudio({ headless: Boolean(values.check) });
    const owner = await studio.login(values.lang);
    const [guest] = await openPilotGuests(studio, owner, values.lang);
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
        const result = images.length === 5 && images.every((image, i) => i === 0
          ? image.width === 2700 && image.height === 1800 : image.width === 2400 && image.height === 1600);
        for (const image of images) image.close();
        return result;
      });
      if (!valid || studio.errors.length) throw new Error('fixtures');
      // Only this disposable check uploads the kit's actual cover. Human sessions start empty.
      await owner.goto('/admin/settings');
      const editor = owner.locator('details.admin-service-editor').filter({ has: owner.locator('.admin-home-hero-buttons') });
      await editor.locator('summary').click();
      const { homeHeroImageRevision } = await publishHomePhoto(owner, editor, files[0]);
      await guest.reload();
      await guest.waitForFunction((path) => [...document.querySelectorAll('.site-hero__art img')]
        .some((img) => img.naturalWidth > 0 && img.currentSrc.startsWith(location.origin + path)),
        '/service-media/home-hero/' + homeHeroImageRevision + '/');
      if (studio.errors.length) throw new Error('cover');
      console.log(fr
        ? 'Les trois sessions sont isolées. Les cinq images sont lisibles et un invité voit la photo d’accueil publiée.'
        : 'Verified three isolated sessions, five readable images and the published homepage photo in a guest session.');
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
