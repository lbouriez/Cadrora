import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { openShowcase } from '../../tests/integration/demoSite.mjs';
import { buildShowcase } from '../../tests/integration/studio.mjs';
import { prepareFirstLook } from './firstLook.mjs';

const { values: { slot, lang } } = parseArgs({ options: {
  slot: { type: 'string' }, lang: { type: 'string', default: 'fr' }, built: { type: 'boolean' },
} });
const formats = { A: [320, 568], B: [320, 667], C: [390, 844], D: [1280, 720], E: [1366, 768] };
if (!Object.hasOwn(formats, slot) || !['fr', 'en'].includes(lang) || !process.stdin.isTTY) {
  console.error('npm run pilot:showcase -- --slot A --lang fr     (A–E, fr/en)');
  process.exitCode = 1;
} else {
  const fr = lang === 'fr';
  let site;
  try {
    console.log(fr ? 'Préparez la fenêtre à l’écart de la personne.' : 'Prepare the window out of the participant’s sight.');
    buildShowcase();
    site = await openShowcase({ headless: false });
    const page = await site.firstVisit(lang, ...formats[slot]);
    await prepareFirstLook(page, lang);
    console.log(fr
      ? 'Fenêtre prête. Montrez « Commencer ». Après cinq secondes, recueillez la réponse avant « Continuer ».'
      : 'Window ready. Show “Start”. After five seconds, collect the answer before “Continue”.');
    console.log(fr
      ? 'Laissez explorer la démonstration. Les guides sont des copies locales. Fermez la fenêtre ou appuyez sur Entrée pour terminer.'
      : 'Allow free exploration. Guides are local copies. Close the window or press Enter here to finish.');
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    await new Promise(resolve => {
      const finish = () => terminal.close();
      terminal.once('line', finish);
      terminal.once('SIGINT', finish);
      page.once('close', finish);
      process.once('SIGTERM', finish);
      terminal.once('close', () => {
        process.off('SIGTERM', finish);
        page.off('close', finish);
        resolve();
      });
      if (page.isClosed()) finish();
    });
    if (site.errors.length) throw new Error('render');
  } catch {
    console.error(fr ? 'Essai interrompu. Vérifiez la compilation Cadrora, Chromium et les données de démonstration.'
      : 'Session interrupted. Check the Cadrora build, Chromium and the demo fixtures.');
    process.exitCode = 1;
  } finally { await site?.close(); }
}
