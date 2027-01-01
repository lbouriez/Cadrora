import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildEnvironment } from '../release/buildEnvironment.mjs';

// Kidhoot and ReKindle use the same release calendar and commit-count offset.
const buildOffset = 50;
const manifest = 'release-version.json';

export function resolveReleaseVersion(stored, now = new Date()) {
  if (typeof stored !== 'string' || !/^\d{2}\.(?:0[1-9]|1[0-2])\.[1-9]\d*$/u.test(stored)) {
    throw new Error('release-version.json must contain a version in YY.MM.N format (N starts at 1).');
  }
  const month = now.toISOString().slice(2, 7).replace('-', '.');
  const version = stored.startsWith(month + '.') ? stored : month + '.1';
  const [year, number, iteration] = version.split('.');
  return { version, semver: [Number(year), Number(number), iteration].join('.') };
}

function readRelease(root, now) {
  return resolveReleaseVersion(JSON.parse(readFileSync(join(root, manifest), 'utf8'))?.version, now);
}

// Only an explicit release increment writes the tracked manifest. The automatic
// first release of a new UTC month already occupies .1.
export function bumpRelease(args, root = process.cwd(), now = new Date()) {
  const { version } = readRelease(root, now);
  const month = version.slice(0, 5);
  if (args.length > 1 || (args.length === 1 && args[0] !== month)) {
    throw new Error('Use --bump-release with no argument or the current UTC month (' + month + ').');
  }
  const next = month + '.' + (BigInt(version.slice(6)) + 1n);
  writeFileSync(join(root, manifest), JSON.stringify({ version: next }, null, 2) + '\n');
  return version + ' → ' + next;
}

export function buildVersion(root = process.cwd(), now = new Date(), env = process.env) {
  const release = readRelease(root, now);
  const git = (...args) => {
    const result = spawnSync('git', ['--no-replace-objects', ...args], {
      cwd: root, env: buildEnvironment(env, { GIT_TERMINAL_PROMPT: '0' }),
      encoding: 'utf8', timeout: 90_000, windowsHide: true,
    });
    // A fetch diagnostic can include a private remote URL.
    if (result.status !== 0) throw new Error('Cannot determine the Cadrora build number. Check Git and the full checkout history.');
    return result.stdout.trim();
  };
  const commitSha = git('rev-parse', '--verify', 'HEAD');
  if (env.WORKERS_CI_COMMIT_SHA && env.WORKERS_CI_COMMIT_SHA !== commitSha) {
    throw new Error('Workers Builds revision differs from the checkout.');
  }
  if (git('rev-parse', '--is-shallow-repository') === 'true') {
    // Workers Builds controls its own checkout depth. Complete only the
    // commit graph in that disposable workspace, never in a local checkout.
    if (env.WORKERS_CI === '1' || env.WORKERS_CI === 'true' || env.WORKERS_CI_COMMIT_SHA) {
      git('fetch', '--no-tags', '--unshallow', '--filter=tree:0', '--no-recurse-submodules', 'origin', commitSha);
    }
    if (git('rev-parse', '--is-shallow-repository') !== 'false') {
      throw new Error('A shallow checkout cannot supply a build number. Run git fetch --unshallow and retry.');
    }
  }
  const count = Number(git('rev-list', '--count', commitSha));
  const buildNumber = count + buildOffset;
  if (count < 1 || !Number.isSafeInteger(buildNumber)) throw new Error('Invalid Git commit count.');
  return {
    ...release, buildNumber, display: release.version + '-' + buildNumber, commitSha,
    branch: env.WORKERS_CI_BRANCH || env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || git('branch', '--show-current') || null,
    commitDate: git('log', '-1', '--format=%cI', commitSha),
    generatedAt: now.toISOString(),
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length === 0) console.log(JSON.stringify(buildVersion(), null, 2));
  else if (args[0] === '--bump-release') console.log(bumpRelease(args.slice(1)));
  else throw new Error('Usage: node scripts/build/version.mjs [--bump-release [YY.MM]]');
}
