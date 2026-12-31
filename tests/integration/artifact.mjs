// Verify both binding plans with the actual compiler and Wrangler, without deploying.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { prepareArtifact, applyBuiltWorker, verifyArtifact } from '../../scripts/instances/artifact.mjs';
import { instanceResourceNames, instanceWranglerConfig } from '../../scripts/instances/instanceConfig.mjs';
import { releaseMessage } from '../../scripts/instances/releaseProof.mjs';
import { prepareRemoteSecrets } from '../../scripts/release/remoteConfig.mjs';
import { buildEnvironment } from '../../scripts/release/buildEnvironment.mjs';
import { loadSiteProfile } from '../../scripts/sites/loadProfile.mjs';
import { buildStudio } from './studio.mjs';

const cli = resolve('node_modules/wrangler/bin/wrangler.js');
const site = loadSiteProfile('studio');
const base = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
const fixture = {
  ADMIN_SECRET_HASH: 'hmac-sha256$' + 'a'.repeat(43) + '$' + 'b'.repeat(43),
  AUTH_PEPPER: 'c'.repeat(33) + '$EXAMPLE',
  TURNSTILE_SECRET_KEY: 'fixture-$EXAMPLE',
};

async function checkPlan(root, faces) {
  const env = buildEnvironment(process.env, {
    CI: 'true', NO_COLOR: '1', HOME: root, USERPROFILE: root, XDG_CONFIG_HOME: root,
    CADRORA_SITE: 'studio', CADRORA_HOSTNAME: 'studio.example.org', CADRORA_SEED_DEMO: 'false',
  });
  const target = { instance: faces ? 'rehearsal-a' : 'rehearsal-b', hostname: env.CADRORA_HOSTNAME };
  const release = await prepareArtifact(root, target, site, faces, env);
  assert.deepEqual(await verifyArtifact(root, target, site, faces, env), release);

  const config = instanceWranglerConfig(base, instanceResourceNames(target.instance),
    '00000000-0000-0000-0000-000000000000', target.hostname, '../../..', site, env, {
      faces, resourceId: 'a'.repeat(32),
    });
  await applyBuiltWorker(root, config, '../../..');
  assert.equal(config.routes ?? config.route, undefined);
  assert.equal(config.vectorize?.length ?? 0, faces ? 1 : 0);
  assert.equal(config.r2_buckets.length, faces ? 2 : 1);
  const path = join(root, '.artifacts', 'instances', target.instance, 'wrangler.json');
  await writeFile(path, JSON.stringify(config, null, 2) + '\n', { flag: 'wx' });

  const credentials = await prepareRemoteSecrets(fixture);
  const out = join(root, 'out');
  try {
    const result = spawnSync(process.execPath, [cli, 'deploy', '--dry-run', '--outdir', out, '--config', path,
      '--secrets-file', credentials.secretsPath, '--tag', release.id, '--message', releaseMessage(release), '--env='],
    { cwd: root, env, encoding: 'utf8', timeout: 90_000 });
    if (result.error) throw result.error;
    const output = result.stdout + result.stderr;
    for (const value of Object.values(fixture)) {
      assert.ok(!output.includes(value), 'Unexpected synthetic credential in Wrangler output');
    }
    assert.equal(result.status, 0, 'Wrangler must accept the verified release in dry-run mode');
    assert.match(output, /dry-run/u);
  } finally {
    await credentials.cleanup();
  }

  await assert.rejects(access(credentials.secretsPath), { code: 'ENOENT' });
  const built = await readFile(join(root, 'dist/cadrora/index.js'));
  const candidate = await readFile(join(out, 'index.js'));
  assert.ok(candidate.equals(built), 'The dry-run Worker must match the preview byte for byte');
  assert.deepEqual(await verifyArtifact(root, target, site, faces, env), release);
  console.log('Verified dry-run Worker', built.length, 'bytes, face search', faces, 'release', release.id);
}

buildStudio();
await mkdir('.artifacts', { recursive: true });
for (const faces of [true, false]) {
  // Preparing an artifact writes its release marker and binding plan. Never alter the tested source build.
  const root = await mkdtemp(resolve('.artifacts', 'inspect-build-'));
  try {
    await cp('dist', join(root, 'dist'), { recursive: true });
    await checkPlan(root, faces);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
