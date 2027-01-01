import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import prepare from '../../../integrations/lightroom/Cadrora.lrplugin/Export.lua?raw';
import info from '../../../integrations/lightroom/Cadrora.lrplugin/Info.lua?raw';
import main from '../../../integrations/lightroom/Cadrora.lrplugin/Import.lua?raw';
import matcher from '../../../integrations/lightroom/Cadrora.lrplugin/Selection.lua?raw';
import fr from '../../../integrations/lightroom/Cadrora.lrplugin/TranslatedStrings_fr.txt?raw';
import guide from '../../../integrations/lightroom/README.txt?raw';

// Included in a lazy chunk. No visit to GitHub or upload of the selection.
export async function lightroomPlugin() {
  const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false, level: 0 });
  await writer.add('README.txt', new TextReader(guide));
  for (const [name, source] of Object.entries({
    'Info.lua': info, 'Export.lua': prepare, 'Import.lua': main, 'Selection.lua': matcher, 'TranslatedStrings_fr.txt': fr,
  })) await writer.add('Cadrora.lrplugin/' + name, new TextReader(source));
  return writer.close();
}
