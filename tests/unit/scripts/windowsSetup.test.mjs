import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Windows guided setup', () => {
  it('provides matching English and French prompts', () => {
    const english = JSON.parse(readFileSync('scripts/setup/messages.en.json', 'utf8'));
    const french = JSON.parse(readFileSync('scripts/setup/messages.fr.json', 'utf8'));
    expect(Object.keys(french).sort()).toEqual(Object.keys(english).sort());
    expect(french.done).toContain('docs/livraison-privee.md');
    expect(english.done).toContain('docs/after-deployment.md');
    for (const [key, value] of Object.entries(english)) {
      expect(french[key].length).toBeGreaterThan(0);
      expect(french[key].match(/\{\d+\}/gu)).toEqual(value.match(/\{\d+\}/gu));
    }
  });
  it('provides matching GitHub guidance and placeholders in both languages', () => {
    const english = JSON.parse(readFileSync('scripts/setup/messages.github.en.json', 'utf8'));
    const french = JSON.parse(readFileSync('scripts/setup/messages.github.fr.json', 'utf8'));
    expect(Object.keys(french).sort()).toEqual(Object.keys(english).sort());
    for (const [key, value] of Object.entries(english)) expect(french[key].match(/\{\d+\}/gu)).toEqual(value.match(/\{\d+\}/gu));
  });
  it.each([
    ['en', 'Cloudflare API token', 'for the entire repository'],
    ['fr', 'jeton API Cloudflare', 'pour tout le dépôt'],
  ])('explains token permissions and repository-wide activation in %s', (language, token, scope) => {
    const messages = JSON.parse(readFileSync(`scripts/setup/messages.${language}.json`, 'utf8'));
    expect(messages.token).toContain(token);
    expect(messages.tokenRecoveryAction).toContain(token);
    expect(Object.values(messages).join('\n')).not.toMatch(/API key|clé API|Workers R2 Storage Edit/iu);
    expect(messages.tokenStep).toContain('Workers R2 Storage Write');
    expect(messages.maintenanceTokenStep).toContain('Workers R2 Storage Read');
    expect(messages.r2Help).toContain('Workers R2 Storage Read');
    expect(messages.r2Help).toContain('Workers R2 Storage Write');

    const github = JSON.parse(readFileSync(`scripts/setup/messages.github.${language}.json`, 'utf8'));
    expect(github.githubSummary).toContain(`GitHub Actions ${scope}`);
    expect(github.githubRepositoryReady).toContain(`GitHub Actions ${scope}`);
    expect(github.githubSummary).toContain('publish-sites.yml');
  });
  it('keeps the graphical installer bilingual with a local, quoted Windows launcher', () => {
    const read = language => JSON.parse(readFileSync(`scripts/setup/desktop/${language}.json`, 'utf8'));
    expect(Object.keys(read('fr')).sort()).toEqual(Object.keys(read('en')).sort());
    expect(read('fr').steps).toHaveLength(5);
    for (const language of ['en', 'fr']) {
      const base = Object.assign({}, ...['', 'github.'].map(scope =>
        JSON.parse(readFileSync('scripts/setup/messages.' + scope + language + '.json', 'utf8'))));
      const { guidance, publish } = read(language);
      expect(guidance.confirm).toContain(publish);
      for (const key of ['githubWatching', 'githubForkRequired', 'githubCheckoutRequired', 'reserved', 'done',
        'commandFailed', 'dependenciesInvalid', 'recoveryHint', 'editTargetLocked', 'editTargetRestart',
        'stateWriteFailed', 'rotateAfterSetup']) expect(guidance[key]).toBeTruthy();
      expect(Object.keys(guidance).sort()).toEqual(Object.keys(read('en').guidance).sort());
      for (const [key, text] of Object.entries(guidance)) {
        expect(text.match(/\{\d+\}/gu)).toEqual(base[key].match(/\{\d+\}/gu));
        expect(text).not.toMatch(/press enter|Entrée|setup\.ps1|-EditAnswers|-ReplaceToken|Ctrl\+C/iu);
      }
    }
    expect(readFileSync('Install Cadrora.cmd', 'utf8')).toContain('-STA -ExecutionPolicy Bypass -File "%~dp0setup-ui.ps1"');
  });
  const shells = [
    ['Windows PowerShell 5.1', join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')],
    ['PowerShell 7', join(process.env.ProgramFiles ?? 'C:/Program Files', 'PowerShell/7/pwsh.exe')],
  ];
  const shellEnv = { ...process.env };
  for (const key of Object.keys(shellEnv)) if (key.toLowerCase() === 'psmodulepath') delete shellEnv[key];
  for (const [name, shell] of shells) {
    it.skipIf(process.platform !== 'win32' || !existsSync(shell))(`renders the desktop installer and pauses before setup in ${name}`, () => {
      for (const test of ['windowsDesktopBridge', 'windowsDesktop']) {
        const output = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', `tests/scripts/${test}.ps1`],
          { encoding: 'utf8', env: shellEnv, timeout: 110_000 });
        expect(output).toContain('checks passed');
      }
    }, 230_000);
    it.skipIf(process.platform !== 'win32' || !existsSync(shell))(`checks legacy keys before replacing an expired token in ${name}`, () => {
      const output = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'tests/scripts/windowsLegacyKeys.ps1'],
        { encoding: 'utf8', env: shellEnv, timeout: 60_000 });
      expect(output).toContain('Legacy key checks passed');
    }, 65_000);
    it.skipIf(process.platform !== 'win32' || !existsSync(shell))(`separates temporary widget tokens in ${name}`, () => {
      const output = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'tests/scripts/windowsPermissions.ps1'],
        { encoding: 'utf8', env: shellEnv, timeout: 20_000 });
      expect(output).toContain('Windows permissions checks passed');
    }, 20_000);
    it.skipIf(process.platform !== 'win32' || !existsSync(shell))(`resumes GitHub publication without replaying writes in ${name}`, () => {
      const environment = { ...process.env, CADRORA_TEST_NODE: process.execPath };
      for (const key of Object.keys(environment)) if (key.toLowerCase() === 'psmodulepath') delete environment[key];
      const output = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'tests/scripts/windowsGitHubSetup.ps1'], {
        encoding: 'utf8', env: environment, timeout: 20_000,
      });
      expect(output).toContain('Windows GitHub setup checks passed');
    }, 20_000);
    it.skipIf(process.platform !== 'win32' || !existsSync(shell))(`logs native commands and preserves Windows failure codes in ${name}`, () => {
      const environment = { ...process.env, CADRORA_TEST_NODE: process.execPath };
      for (const key of Object.keys(environment)) if (key.toLowerCase() === 'psmodulepath') delete environment[key];
      const output = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'tests/scripts/windowsSetupLogging.ps1'], {
        encoding: 'utf8', env: environment, timeout: 20_000,
      });
      expect(output).toContain('Windows setup logging checks passed');
    }, 20_000);
    it.skipIf(process.platform !== 'win32' || !existsSync(shell))(`renders a read-only FR/EN preview and visible defaults in ${name}`, () => {
      const environment = { ...process.env };
      for (const key of Object.keys(environment)) if (key.toLowerCase() === 'psmodulepath') delete environment[key];
      const output = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'tests/scripts/windowsSetupUi.ps1'], {
        encoding: 'utf8', env: environment, timeout: 10_000,
      });
      expect(output).toContain('Windows setup UI checks passed');
    });
    it.skipIf(process.platform !== 'win32' || !existsSync(shell))(`exercises offline orchestration and real private-folder permissions in ${name}`, () => {
      const environment = { ...process.env, CADRORA_TEST_NODE: process.execPath };
      // Node does not perform PowerShell 7's module-path cleanup when starting 5.1.
      for (const key of Object.keys(environment)) if (key.toLowerCase() === 'psmodulepath') delete environment[key];
      const output = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'tests/scripts/windowsSetup.ps1'], {
        encoding: 'utf8', env: environment, timeout: 60_000,
      });
      expect(output).toContain('Windows setup offline checks passed');
    }, 65_000);
  }
});
