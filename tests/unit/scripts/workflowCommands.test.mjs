import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Execute the Bash actually sent to the Ubuntu runner. No account or network.
function step(file, title) {
  const source = readFileSync('.github/workflows/' + file + '.yml', 'utf8').replaceAll('\r\n', '\n');
  const section = source.split('      - name: ' + title + '\n')[1]?.split('\n      - ')[0];
  if (!section?.includes('shell: bash')) throw new Error('Missing Bash step: ' + title);
  const run = section.split('        run: |\n')[1]?.match(/^(?: {10}[^\n]*\n?)+/u)?.[0];
  if (!run) throw new Error('Missing script: ' + title);
  return run.replace(/^ {10}/gmu, '');
}

function run(script, values) {
  return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
    encoding: 'utf8', env: { ...values, PATH: '/usr/bin:/bin' },
  });
}

describe.skipIf(process.platform !== 'linux')('Ubuntu workflow shell commands', () => {
  const guard = `curl() {
    case "$*" in
      *"https://studio.example.org/") printf 'HTTP/2 200\\r\\n%s\\r\\n' "$HSTS" ;;
      *"http://studio.example.org/") printf 'HTTP/1.1 301\\r\\nLocation: %s\\r\\n' "$TARGET" ;;
      *) return 1 ;;
    esac
  }
  ` + step('publish-site', 'Verify domain HTTPS policy');
  const host = 'studio.example.org';
  const redirect = 'https://' + host + '/';
  const hsts = 'Strict-Transport-Security: max-age=86400';
  it.each([
    [hsts, redirect, 0],
    [hsts + '; includeSubDomains', redirect, 1],
    [hsts + '; PRELOAD', redirect, 1],
    ['Strict-Transport-Security: max-age=0', redirect, 1],
    ['', redirect, 1],
    [hsts, redirect + 'somewhere-else', 1],
  ])('checks the exact HSTS and redirect policy (%s, %s)', (HSTS, TARGET, status) => {
    const result = run(guard, { CADRORA_HOSTNAME: host, HSTS, TARGET });
    expect(result.status, result.stderr).toBe(status);
  });

  it.each(['studio', 'cadrora'])('passes each spec and both Playwright projects for %s', (site) => {
    const spec = step('browser-tests', 'Check public documents, consent and owner settings on desktop and mobile');
    const result = run('npx() { printf "%s\\n" "$@"; }\n' + spec, { CADRORA_SITE: site });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual([
      'playwright', 'test', 'performance-site-profile', 'request-policy-site-profile', 'service-loading-site-profile', 'contact-site-profile',
      'masthead-site-profile',
      ...(site === 'studio' ? ['selected-site-profile', 'editorial-site-profile', 'studio-site-profile',
        'service-photo-site-profile', 'session-pricing-site-profile', 'session-details-site-profile']
        : ['public-website', 'public-quality', 'editorial-site-profile', 'showcase-copy-site-profile', 'import-journal-storage']),
      '--project=desktop-chromium', '--project=mobile-chromium', '--reporter=dot',
    ]);
  });

  it('keeps both browser sizes and the session and contact checks in the extended publication smoke test', () => {
    const script = step('publish-site', 'Check the selected studio on desktop and phone');
    const result = run('npx() { printf "%s\\n" "$@"; }\n' + script, {});
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual([
      'playwright', 'test', 'tests/e2e/site-profile.spec.ts', 'tests/e2e/service-photo-site-profile.spec.ts',
      'tests/e2e/sessions-visibility-site-profile.spec.ts', 'tests/e2e/session-pricing-site-profile.spec.ts',
      'tests/e2e/session-details-site-profile.spec.ts', 'tests/e2e/contact-site-profile.spec.ts',
      'tests/e2e/showcase-copy-site-profile.spec.ts',
      '--project=desktop-chromium', '--project=mobile-chromium', '--reporter=dot',
    ]);
  });

  it('runs both WebKit checks on the already tested Studio build', () => {
    const script = step('browser-tests', 'Verify private storage, delivery and shared selection on WebKit');
    const result = run('npx() { echo "npx $*"; }\nnpm() { echo "npm $*"; }\n' + script, { CADRORA_SITE: 'studio' });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual([
      'npx playwright install --with-deps webkit',
      'npm run test:studio -- --built --browser=webkit',
      'npm run test:selection -- --built --browser=webkit',
    ]);
  });
});
