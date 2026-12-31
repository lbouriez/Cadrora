import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildEnvironment } from './buildEnvironment.mjs';

const wranglerPath = 'node_modules/wrangler/bin/wrangler.js';

export function usage(command) {
  return `Usage: ${command} (--production | --env preview) --confirm\n`;
}

export function parseReleaseTarget(argumentsList) {
  const production = argumentsList.includes('--production');
  const environmentIndex = argumentsList.indexOf('--env');
  const environment = environmentIndex >= 0 ? argumentsList[environmentIndex + 1] : undefined;
  const known = new Set(['--production', '--env', '--confirm']);
  const unknown = argumentsList.filter((argument, index) => !known.has(argument) && index !== environmentIndex + 1);
  if (unknown.length > 0 || (environmentIndex >= 0 && !environment)) {
    throw new Error('Unsupported deployment option.');
  }
  if (production === Boolean(environment)) {
    throw new Error('Choose exactly one target: --production or --env preview.');
  }
  if (environment && environment !== 'preview') {
    throw new Error('Only the isolated preview environment is supported by this release path.');
  }
  if (!argumentsList.includes('--confirm')) {
    throw new Error('Remote migration/deployment requires an explicit --confirm.');
  }
  return production ? { cloudflareEnv: undefined, label: 'production', migrationArgs: ['--env='] } : {
    cloudflareEnv: 'preview',
    label: 'preview',
    migrationArgs: ['--env', 'preview'],
  };
}

export function runWrangler(argumentsList, environment = process.env) {
  if (!existsSync(wranglerPath)) throw new Error('Wrangler is not installed. Run npm ci first.');
  // Release targets already require the explicit --confirm safety fence. Mark
  // Wrangler invocations as CI so D1 never waits for an unavailable terminal
  // confirmation inside Cloudflare Workers Builds.
  const nonInteractiveEnvironment = { ...environment, CI: 'true' };
  const json = argumentsList.includes('--json');
  const result = spawnSync(process.execPath, [wranglerPath, ...argumentsList], {
    env: nonInteractiveEnvironment,
    stdio: json ? 'pipe' : 'inherit',
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Wrangler exited with status ${String(result.status ?? 1)}.`);
  if (json) {
    try { return JSON.parse(result.stdout); }
    catch { throw new Error('Wrangler returned an unreadable D1 response. Check the selected account and binding.'); }
  }
}

export function runNpmBuild(cloudflareEnv) {
  const environment = buildEnvironment(process.env, { CADRORA_SITE: 'cadrora', VITE_APP_NAME: 'Cadrora',
    ...(cloudflareEnv ? { CLOUDFLARE_ENV: cloudflareEnv } : {}) });
  const npmCli = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  const result = spawnSync(process.platform === 'win32' ? process.execPath : 'npm',
    process.platform === 'win32' ? [npmCli, 'run', 'build'] : ['run', 'build'], {
    env: environment,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Build exited with status ${String(result.status ?? 1)}.`);
}
