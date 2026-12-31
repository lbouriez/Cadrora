import { parseArgs } from 'node:util';
import { createArchive, verifyArchive } from './archive.mjs';
import { ArchiveError, assertArchive } from './data.mjs';
import { remoteReader } from './remote.mjs';
import { parseInstanceArguments, assertSiteTarget } from '../instances/instanceConfig.mjs';
import { listSiteProfiles, loadSiteProfile } from '../sites/loadProfile.mjs';

const usage = `
npm run backup:create -- --instance luna --hostname studio.example.org --out <new-folder>
npm run backup:verify -- --from <backup-folder>
npm run backup:restore -- --from <backup-folder> --to <new-private-local-folder>

Export uses verified read access to one existing studio. Restore is local only.
Use an encrypted, access-controlled folder. Keep AUTH_PEPPER separately.
`;
function progress(current, total) {
  if (current % 50 === 0 || current === total) console.log('Media', current + '/' + total);
}

async function run(command, args) {
  const records = {
    create: ['instance', 'hostname', 'out'],
    verify: ['from'],
    restore: ['from', 'to'],
  };
  if (args.includes('--help')) { console.log(usage); return; }
  assertArchive(Object.hasOwn(records, command), usage);
  const keys = records[command];
  const { values } = parseArgs({
    args, options: Object.fromEntries(keys.map((key) => [key, { type: 'string' }])), strict: true,
  });
  assertArchive(args.length === keys.length * 2 && keys.every((key) => values[key]?.trim()), usage);
  if (command === 'create') {
    const target = parseInstanceArguments(['--instance', values.instance, '--hostname', values.hostname, '--confirm']);
    const profile = loadSiteProfile(process.env.CADRORA_SITE?.trim() || 'studio');
    assertSiteTarget(profile, target, false, listSiteProfiles());
    const auth = { accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN };
    assertArchive(/^[a-f0-9]{32}$/u.test(auth.accountId) && auth.token?.trim(),
      'Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN privately before exporting.');
    console.log('Verifying private resources for', target.hostname);
    const reader = await remoteReader({ ...target, profile: profile.id }, auth);
    await createArchive(reader, values.out, profile.id, progress);
  }
  if (command === 'restore') {
    const { restoreLocal } = await import('./restore.mjs');
    console.log(JSON.stringify(await restoreLocal(values.from, values.to, progress)));
  } else {
    const { manifest } = await verifyArchive(command === 'create' ? values.out : values.from);
    console.log(JSON.stringify(manifest));
  }
}

run(process.argv[2], process.argv.slice(3)).catch((error) => {
  // Never include provider errors, filenames, credentials, database cells or request bodies.
  console.error(error instanceof ArchiveError ? error.message :
    'Could not complete this operation. Check the arguments, permissions, file integrity and free storage. Treat partial folders as private and incomplete.');
  process.exitCode = 1;
});
