import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { buildVersion, bumpRelease, resolveReleaseVersion } from '../../../scripts/build/version.mjs';
import { buildEnvironment } from '../../../scripts/release/buildEnvironment.mjs';
import { loadSiteProfile } from '../../../scripts/sites/loadProfile.mjs';

const january = new Date('2027-01-01T00:00:00Z');
const temp = [];
function directory() {
  const path = mkdtempSync(join(tmpdir(), 'cadrora-version-'));
  temp.push(path);
  return path;
}

function git(root, ...args) {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgSign=false', ...args],
    { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
}

afterEach(() => {
  for (const root of temp.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

describe('calendar releases', () => {
  it('uses the UTC build month, preserves the current iteration and starts each new month at one', () => {
    const end = new Date('2027-01-01T00:59:59+01:00');
    expect(resolveReleaseVersion('26.12.7', end)).toEqual({ version: '26.12.7', semver: '26.12.7' });
    expect(resolveReleaseVersion('26.12.7', january)).toEqual({ version: '27.01.1', semver: '27.1.1' });
    expect(resolveReleaseVersion('27.01.12', january).version).toBe('27.01.12');
    expect(resolveReleaseVersion('27.01.12', new Date('2027-02-01T00:00:00Z')).version).toBe('27.02.1');
  });

  it.each(['27.1.1', '27.00.1', '27.13.1', '27.01.0', '27.01.01', '27.01.1-2', '27.01.1\n', null, 0])(
    'refuses malformed release %s', value => {
      expect(() => resolveReleaseVersion(value, january)).toThrow('YY.MM.N');
    },
  );

  it('increments only the current month and refuses to rewrite it on an invalid request', () => {
    const root = directory();
    const path = join(root, 'release-version.json');
    writeFileSync(path, '{"version":"26.12.47"}\n');
    expect(bumpRelease([], root, january)).toBe('27.01.1 → 27.01.2');
    expect(bumpRelease(['27.01'], root, january)).toBe('27.01.2 → 27.01.3');
    for (const args of [['26.12'], ['27.02'], ['27.01', 'extra']]) {
      expect(() => bumpRelease(args, root, january)).toThrow('current UTC month');
    }
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: '27.01.3' });
  });
});

describe('public build identity', () => {
  it('counts commits, not CI attempts, and resolves a shallow Workers checkout at the same revision', () => {
    const root = directory();
    const path = join(root, 'release-version.json');
    const source = '{"version":"26.12.3"}\n';
    writeFileSync(path, source);
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'add', 'release-version.json');
    git(root, 'commit', '-qm', 'first');
    expect(buildVersion(root, january, { PATH: process.env.PATH }).display).toBe('27.01.1-51');
    git(root, 'switch', '-qc', 'feature');
    git(root, 'commit', '-qm', 'feature', '--allow-empty');
    git(root, 'switch', '-q', 'main');
    git(root, 'commit', '-qm', 'next', '--allow-empty');
    git(root, 'merge', '-q', '--no-ff', '-m', 'merge feature', 'feature');
    const commitSha = git(root, 'rev-parse', 'HEAD');
    const env = { ...buildEnvironment(process.env), GITHUB_RUN_ID: '12250', GITHUB_RUN_ATTEMPT: '2' };
    const info = buildVersion(root, january, env);
    expect(info).toMatchObject({ commitSha, version: '27.01.1', buildNumber: 54, display: '27.01.1-54', branch: 'main' });
    expect(buildVersion(root, january, { ...env, GITHUB_RUN_ATTEMPT: '3' })).toEqual(info);
    expect(readFileSync(path, 'utf8')).toBe(source);
    const copy = directory();
    git(root, 'config', 'uploadpack.allowFilter', 'true');
    git(root, 'clone', '--quiet', '--depth=1', pathToFileURL(root).href, copy);
    git(copy, 'checkout', '-q', '--detach', commitSha);
    expect(() => buildVersion(copy, january, env)).toThrow('shallow checkout');
    expect(git(copy, 'rev-parse', '--is-shallow-repository')).toBe('true');
    expect(() => buildVersion(copy, january, { ...env, WORKERS_CI_COMMIT_SHA: '0'.repeat(40) })).toThrow('revision differs');
    const worker = { ...env, WORKERS_CI: '1', WORKERS_CI_COMMIT_SHA: commitSha, WORKERS_CI_BRANCH: 'main' };
    expect(buildVersion(copy, january, worker)).toEqual(info);
    expect(buildVersion(copy, january, buildEnvironment(worker))).toEqual(info);
    expect(git(copy, 'status', '--porcelain')).toBe('');
  }, 15_000);

  it('allows only the designated non-secret Workers metadata through the release environment', () => {
    const metadata = { WORKERS_CI: '1', WORKERS_CI_BRANCH: 'main', WORKERS_CI_COMMIT_SHA: 'a'.repeat(40) };
    const result = buildEnvironment({ ...metadata, WORKERS_CI_TOKEN: 'private', CLOUDFLARE_API_TOKEN: 'private' });
    expect(result).toEqual({ ...metadata, WRANGLER_SEND_METRICS: 'false' });
  });

  it('keeps public version disclosure opt-in for site profiles', () => {
    expect(loadSiteProfile('cadrora').showFooterVersion).toBe(true);
    expect(loadSiteProfile('atelier-giulia').showFooterVersion).toBe(true);
    expect(loadSiteProfile('studio').showFooterVersion).toBeFalsy();
  });
});
