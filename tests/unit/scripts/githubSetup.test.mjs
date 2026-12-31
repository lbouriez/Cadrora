import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildMetadata, loadSiteProfile } from '../../../scripts/sites/loadProfile.mjs';
import { copyStudio } from '../../fixtures/instances/renderedSite.mjs';
import { createStudioProfile } from '../../../scripts/setup/siteProfile.mjs';
import { createGitHubSetup, githubRepository, writePublicJson } from '../../../scripts/setup/githubSetup.mjs';
import { deploymentMatrix, setupCommitMessage, validateDeployment, validateWorkflowEnvironment } from '../../../scripts/setup/deploymentConfig.mjs';

const temporary = [];
afterEach(() => { for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'cadrora-github-'));
  temporary.push(root);
  copyStudio(root);
  createStudioProfile(root, { id: 'my-studio', name: "L'Atelier", language: 'en' });
  const directory = join(root, '.artifacts/instances/my-studio');
  mkdirSync(directory, { recursive: true });
  const config = { schemaVersion: 1, repository: 'photographer/Cadrora', branch: 'main', profile: 'my-studio', instance: 'my-studio', hostname: 'photos.example.com', environment: 'my-studio-production' };
  const calls = [];
  const secrets = [];
  const secretValues = new Map();
  const variables = [];
  const remote = { exists: false, runs: [], head: 'a'.repeat(40), local: 'a'.repeat(40), changed: ['.cadrora/deployments/my-studio.json'], staged: [], jobs: [], events: [] };
  const env = { CADRORA_GIT_EXE: 'fake-git', CADRORA_GH_EXE: 'fake-gh', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
    CLOUDFLARE_API_TOKEN: 'private-cloudflare-token', TURNSTILE_SECRET_KEY: 'private-turnstile-key', VITE_TURNSTILE_SITE_KEY: 'public-turnstile-site-key' };
  const credentials = () => {
    const password = 'private-admin-password'; const pepper = 'p'.repeat(43); const salt = 's'.repeat(43);
    const hash = createHmac('sha256', `cadrora-password-admin-v1:${pepper}`).update(`${salt}:${password}`).digest('base64url');
    writeFileSync(join(directory, 'admin-credentials.env'), `ADMIN_PASSWORD=${password}\nAUTH_PEPPER=${pepper}\nADMIN_SECRET_HASH=hmac-sha256$${salt}$${hash}\n`);
  };
  const run = (executable, args, options) => {
    calls.push({ executable, args, hasInput: options.input !== undefined });
    const ok = (value = '') => ({ code: 0, stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr: '' });
    if (executable === process.execPath) { credentials(); return ok(); }
    if (executable === 'fake-git') {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return ok(root);
      if (args[0] === 'remote') return ok('https://github.com/photographer/Cadrora.git');
      if (args[0] === 'branch') return ok('main');
      if (args[0] === 'check-ref-format') return ok();
      if (args[0] === 'ls-remote') return ok(`${remote.head}\trefs/heads/main`);
      if (args[0] === 'diff') {
        const paths = args.includes('--cached') ? remote.stagedPaths ?? remote.changed : remote.changed;
        return ok(paths.flatMap((path) => ['M', path]).join('\0'));
      }
      if (args[0] === 'read-tree') return ok();
      if (args[0] === 'write-tree') return ok((options.indexFile ? remote.tree : undefined) ?? 't'.repeat(40));
      if (args[0] === 'cat-file') return ok(readFileSync(join(root, args[2].split(':')[1]), 'utf8'));
      if (args[0] === 'ls-tree') return ok(args.slice(args.indexOf('--') + 1)
        .concat(readdirSync('public/brand').map(name => 'public/brand/' + name))
        .map((path) => '100644 blob ' + 'b'.repeat(40) + '\t' + path).join('\0'));
      if (args[0] === 'rev-parse' && args[1] === 'HEAD^{tree}') return ok('t'.repeat(40));
      if (args[0] === 'ls-files') return ok();
      if (args[0] === 'rev-parse') return ok(args[1] === 'HEAD^' ? 'a'.repeat(40) : remote.local);
      if (args[0] === 'log') return ok('Set up my-studio\n\nCadrora-Setup: my-studio-production');
      if (args[0] === 'diff-tree') return ok('.cadrora/deployments/my-studio.json');
      if (args[0] === 'add') { if (!options.indexFile) remote.staged = args.slice(2); return ok(); }
      if (args.includes('commit')) { remote.local = 'b'.repeat(40); remote.changed = []; return ok(); }
      if (args[0] === 'push') { remote.head = remote.local; remote.events.push('push'); return ok(); }
      throw new Error(`Unexpected git command ${args[0]}`);
    }
    if (args[0] === 'repo') return ok({ nameWithOwner: config.repository, isFork: true, viewerPermission: 'ADMIN' });
    if (args[0] === 'variable') {
      if (!args.includes('--env')) return ok();
      const name = args[2]; const value = args[args.indexOf('--body') + 1];
      const old = variables.find((item) => item.name === name);
      if (old) old.value = value; else variables.push({ name, value });
      return ok();
    }
    if (args[0] === 'secret') {
      expect(options.input).toBeTruthy();
      const name = args[2];
      secretValues.set(name, options.input);
      const old = secrets.find((item) => item.name === name);
      if (old) old.updated_at = '2026-11-03T12:00:00Z'; else secrets.push({ name, updated_at: '2026-11-03T12:00:00Z' });
      return ok();
    }
    const method = args[args.indexOf('--method') + 1];
    const path = args[5];
    if (path === 'user') return ok({ login: 'photographer', id: 1234 });
    if (path.endsWith('/variables?per_page=100')) return ok({ variables });
    if (path.endsWith('/secrets?per_page=100')) return ok({ secrets });
    if (path.endsWith(`/environments/${config.environment}`)) {
      if (method === 'PUT') { remote.exists = true; return ok({}); }
      return remote.exists ? ok({ deployment_branch_policy: remote.policy ?? { custom_branch_policies: true } }) : { code: 1, stdout: '', stderr: 'HTTP 404' };
    }
    if (path.includes('deployment-branch-policies')) return ok({ branch_policies: remote.policies ?? [{ name: 'main', type: 'branch' }] });
    if (path.includes('/branches/')) return ok({ protected: Boolean(remote.protected) });
    if (path.endsWith('/actions/permissions')) return ok({ enabled: remote.actionsEnabled ?? true });
    if (path.endsWith('/actions/variables/CADRORA_DEPLOY_ENABLED')) return ok({ value: remote.deployEnabled ?? 'true' });
    if (path.endsWith('/enable')) { remote.events.push('enable'); return ok(); }
    if (path.includes('/runs?')) return ok({ workflow_runs: remote.runs });
    if (path.endsWith('/dispatches')) {
      remote.dispatch = JSON.parse(options.input);
      remote.events.push('dispatch'); return ok();
    }
    if (path.endsWith('/jobs?per_page=100')) return ok({ jobs: remote.runJobs?.[path.split('/').at(-2)] ?? remote.jobs });
    if (path.endsWith('/rerun-failed-jobs') || path.endsWith('/rerun')) { remote.events.push(path.endsWith('/rerun') ? 'refresh' : 'retry'); return ok(); }
    if (path.includes('/actions/runs/')) {
      const run = remote.runs.find(({ id }) => id === Number(path.split('/').at(-1)));
      return run ? ok(run) : { code: 1, stdout: '', stderr: 'HTTP 404' };
    }
    throw new Error(`Unexpected API path ${path}`);
  };
  const service = () => createGitHubSetup({ root, directory, env, run });
  return { root, directory, config, calls, secrets, secretValues, variables, remote, env, service, credentials, run };
}

function legacySetup() {
  const f = fixture();
  f.service().prepare(f.config);
  f.service().configure(f.config);
  f.service().publish(f.config);
  const path = join(f.directory, 'github-state.json');
  const { identity, commit, pushedCommit, secretSignature, secretDates } = JSON.parse(readFileSync(path, 'utf8'));
  // Older releases stored one aggregate and four GitHub timestamps. Their
  // original run is no longer listed, and the synchronized branch has moved.
  writePublicJson(path, { identity, commit, pushedCommit, secretSignature, secretDates, runId: 42 });
  f.remote.head = f.remote.local = 'e'.repeat(40);
  f.calls.length = 0;
  return { ...f, path };
}

describe('profile and GitHub deployment setup', () => {
  it('lists personal profiles before Git and GitHub CLI are available', () => {
    const f = fixture();
    const request = join(f.directory, 'request.json');
    const result = join(f.directory, 'result.json');
    writePublicJson(request, {});
    const command = spawnSync(process.execPath, [resolve('scripts/setup/githubSetup.mjs'), 'profiles', request, result], {
      cwd: f.root, env: { ...process.env, CADRORA_GIT_EXE: 'offline-git', CADRORA_GH_EXE: 'offline-gh' },
    });
    expect(command.status).toBe(0);
    expect(JSON.parse(readFileSync(result, 'utf8')).value.profiles)
      .toContainEqual(expect.objectContaining({ id: 'my-studio', example: false }));
  });

  it('checks a reserved hostname before running any Git or GitHub command for the proposed target', () => {
    const f = fixture();
    const pinned = createStudioProfile(f.root, { id: 'pinned', name: 'Pinned', language: 'fr' });
    writePublicJson(join(f.root, 'sites/pinned/profile.json'), {
      ...pinned, deployment: { instance: 'pinned', hostname: f.config.hostname },
    });
    expect(() => f.service().prepare(f.config)).toThrow('reserved');
    expect(f.calls).toHaveLength(0);
  });

  it('recognizes a checkout alias but still rejects a different directory', () => {
    const f = fixture();
    const alias = join(f.root, 'checkout-alias');
    symlinkSync(f.root, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const inspectAt = (checkout) => createGitHubSetup({ root: f.root, directory: f.directory, env: f.env,
      run(command, args, options) {
        if (command === 'fake-git' && args[0] === 'rev-parse' && args[1] === '--show-toplevel') {
          return { code: 0, stdout: checkout, stderr: '' };
        }
        return f.run(command, args, options);
      } });
    expect(inspectAt(alias).inspect().repository).toBe(f.config.repository);
    expect(() => inspectAt(join(f.root, 'sites')).inspect()).toThrow('githubCheckoutRequired');
  });
  it('creates a portable bilingual studio, escapes SQL names and preserves owner edits on resume', () => {
    const f = fixture();
    expect(readFileSync(join(f.root, 'sites/my-studio/initial-settings.sql'), 'utf8')).toContain("site_name = 'L''Atelier', default_language = 'en'");
    expect(readFileSync(join(f.root, 'sites/my-studio/theme.css'), 'utf8')).toContain("data-site='my-studio'");
    expect(readFileSync(join(f.root, 'sites/my-studio/site.ts'), 'utf8')).toContain('id: profile.id');
    writeFileSync(join(f.root, 'sites/my-studio/theme.css'), '/* owner changes */');
    createStudioProfile(f.root, { id: 'my-studio', name: "L'Atelier", language: 'en' });
    expect(readFileSync(join(f.root, 'sites/my-studio/theme.css'), 'utf8')).toBe('/* owner changes */');
    expect(() => createStudioProfile(f.root, { id: '../outside', name: 'Name', language: 'fr' })).toThrow('profileInvalid');
    expect(() => createStudioProfile(f.root, { id: 'my-studio', name: 'Someone else', language: 'en' })).toThrow('profileExists');
  });
  it('accepts only a GitHub fork origin, without URL credentials or upstream publication', () => {
    expect(githubRepository('git@github.com:photographer/Cadrora.git')).toBe('photographer/Cadrora');
    for (const remote of ['https://github.com/lbouriez/Cadrora.git', 'https://token@github.com/user/repo', 'https://evil.test/user/repo', '-u origin']) expect(() => githubRepository(remote)).toThrow('githubForkRequired');
  });
  it.each([
    { pages: { home: { fr: { title: 'Accueil' } } } }, { pages: null },
    { shareImage: 'https://external.example.org/image.jpg' }, { locales: { en: 'en_US' } },
    { shareImage: '/brand/missing.jpg' }, { icon: '/brand/missing.png' }, { icon: [] }, { themeColor: 42 },
  ])('refuses incomplete metadata without a fixed origin before GitHub writes %j', (fields) => {
    const f = fixture();
    const profile = loadSiteProfile(f.config.profile, f.root);
    Object.assign(profile.document, fields);
    writePublicJson(join(f.root, 'sites/my-studio/profile.json'), profile);
    expect(() => f.service().prepare(f.config)).toThrow(/site profile/u);
    expect(f.calls.filter(({ args }) => ['variable', 'secret', 'push'].includes(args[0])
      || args.includes('POST') || args.includes('PUT'))).toEqual([]);
  });
  it.each([false, true])('allows both the minimal and complete generated metadata, explicit=%s', (explicit) => {
    const f = fixture();
    if (explicit) {
      const profile = loadSiteProfile(f.config.profile, f.root);
      profile.document.pages = buildMetadata(profile, f.config.hostname).pages;
      writePublicJson(join(f.root, 'sites/my-studio/profile.json'), profile);
    }
    f.service().prepare(f.config);
    expect(f.service().configure(f.config)).toEqual({ configured: true });
  });
  it('requires a new review when the proposed Git tree changes', () => {
    const f = fixture();
    f.service().prepare(f.config);
    f.remote.tree = 'b'.repeat(40);
    expect(() => f.service().configure(f.config)).toThrow('githubFilesChanged');
    expect(f.calls.filter(({ args }) => ['variable', 'secret', 'push'].includes(args[0])
      || args.includes('POST') || args.includes('PUT'))).toEqual([]);
  });
  it.each(['missing', 'empty'])('rejects a %s declared SQL file before configuring GitHub', (problem) => {
    const f = fixture();
    const path = join(f.root, 'sites/my-studio/initial-settings.sql');
    if (problem === 'missing') rmSync(path);
    else writeFileSync(path, '  \n');
    expect(() => f.service().prepare(f.config)).toThrow('profileSettingsInvalid');
    expect(f.calls).toHaveLength(0);
    expect(existsSync(join(f.root, '.cadrora/deployments/my-studio.json'))).toBe(false);
  });
  it('does not generate a mismatched identity from a modified Studio SQL template', () => {
    const f = fixture();
    writeFileSync(join(f.root, 'sites/studio/initial-settings.sql'), 'SELECT 1;');
    expect(() => createStudioProfile(f.root, { id: 'lumen', name: 'Lumen', language: 'en' })).toThrow('profileSettingsInvalid');
    expect(existsSync(join(f.root, 'sites/lumen'))).toBe(false);
  });
  it('writes a reviewed target descriptor, scopes branch/repository and validates workflow variables', () => {
    const f = fixture(); f.service().prepare(f.config);
    expect(deploymentMatrix(f.root, f.config.repository, 'main')).toEqual([{ environment: f.config.environment }]);
    expect(deploymentMatrix(f.root, 'other/fork', 'main')).toEqual([]);
    expect(deploymentMatrix(f.root, f.config.repository, 'feature')).toEqual([]);
    const environment = { GITHUB_REPOSITORY: f.config.repository, GITHUB_REF_NAME: 'main', CADRORA_SITE: f.config.profile,
      CADRORA_INSTANCE: f.config.instance, CADRORA_HOSTNAME: f.config.hostname, CADRORA_ENVIRONMENT: f.config.environment };
    expect(validateWorkflowEnvironment(f.root, environment)).toEqual(f.config);
    const reordered = Object.fromEntries(Object.entries(f.config).reverse());
    expect(f.service().prepare(reordered).config).toEqual(f.config);
    expect(() => validateWorkflowEnvironment(f.root, { ...environment, CADRORA_HOSTNAME: 'other.example.com' })).toThrow('githubConfigConflict');
    expect(() => validateDeployment({ ...f.config, branch: 'main\nrun evil' })).toThrow('githubConfigInvalid');
  });
  it.each([false, true])('binds the face-search choice to the profile descriptor and CI variables: %s', (faceSearch) => {
    const f = fixture();
    const config = { ...f.config, faceSearch };
    f.service().prepare(config); f.service().configure(config);
    const environment = Object.fromEntries(f.variables.map((item) => [item.name, item.value]));
    Object.assign(environment, { GITHUB_REPOSITORY: config.repository, GITHUB_REF_NAME: 'main', CADRORA_ENVIRONMENT: config.environment });
    expect(environment.CADRORA_FACE_SEARCH).toBe(String(faceSearch));
    expect(validateWorkflowEnvironment(f.root, environment)).toEqual(config);
    delete environment.CADRORA_FACE_SEARCH;
    expect(() => validateWorkflowEnvironment(f.root, environment)).toThrow('githubConfigConflict');
  });
  it('keeps interrupted pre-opt-in installations off without allowing an implicit opt-in', () => {
    const f = fixture();
    f.service().prepare(f.config);
    f.env.CADRORA_FACE_SEARCH = 'false';
    f.service().configure(f.config);
    delete f.env.CADRORA_FACE_SEARCH;
    f.service().configure(f.config);
    expect(f.service().settings(f.config).changed).toBe(false);
    const env = Object.fromEntries(f.variables.map((item) => [item.name, item.value]));
    Object.assign(env, { GITHUB_REPOSITORY: f.config.repository, GITHUB_REF_NAME: 'main', CADRORA_ENVIRONMENT: f.config.environment });
    expect(env.CADRORA_FACE_SEARCH).toBe('false');
    expect(validateWorkflowEnvironment(f.root, env).faceSearch).toBe(false);
    expect(() => validateWorkflowEnvironment(f.root, { ...env, CADRORA_FACE_SEARCH: 'true' })).toThrow('githubConfigConflict');
  });
  it('selects only the confirmed studio on setup pushes while ordinary updates still publish the branch', () => {
    const f = fixture();
    f.service().prepare(f.config);
    const other = { ...f.config, hostname: 'other.example.com', instance: 'other', environment: 'other-production' };
    writePublicJson(join(f.root, '.cadrora/deployments/other.json'), other);
    const plan = (message) => deploymentMatrix(f.root, f.config.repository, 'main', '', message);
    expect(plan('Ordinary profile release')).toHaveLength(2);
    expect(plan(setupCommitMessage(f.config))).toEqual([{ environment: f.config.environment }]);
    expect(plan(setupCommitMessage(other) + '\n')).toEqual([{ environment: other.environment }]);
    expect(() => plan(setupCommitMessage({ ...f.config, environment: other.environment }))).toThrow('githubConfigConflict');
    expect(() => plan('Set up other\n\nCadrora-Setup: unknown')).toThrow('githubConfigConflict');
    expect(deploymentMatrix(f.root, f.config.repository, 'main', other.environment)).toEqual([{ environment: other.environment }]);
    const event = join(f.directory, 'push.json');
    const output = join(f.directory, 'outputs.txt');
    writePublicJson(event, { head_commit: { message: setupCommitMessage(other) } });
    const result = spawnSync(process.execPath, [resolve('scripts/setup/deploymentConfig.mjs'), 'matrix'], {
      cwd: f.root, encoding: 'utf8', env: { GITHUB_REPOSITORY: f.config.repository,
        GITHUB_REF_NAME: 'main', GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output },
    });
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(output, 'utf8')).toBe('matrix={"include":[{"environment":"other-production"}]}\ncount=1\n');
  });
  it('stores private values only through stdin and rechecks before reusing remote configuration', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    expect(f.secrets.map((item) => item.name).sort()).toEqual(['ADMIN_SECRET_HASH', 'AUTH_PEPPER', 'CLOUDFLARE_API_TOKEN', 'TURNSTILE_SECRET_KEY']);
    const all = JSON.stringify(f.calls) + readFileSync(join(f.directory, 'github-state.json'), 'utf8');
    for (const value of [f.env.CLOUDFLARE_API_TOKEN, f.env.TURNSTILE_SECRET_KEY, 'private-admin-password', 'p'.repeat(43)]) expect(all).not.toContain(value);
    expect(f.calls.filter((call) => call.args[0] === 'secret').every((call) => call.hasInput && !call.args.includes('--body'))).toBe(true);
    const before = f.calls.filter((call) => call.args[0] === 'secret').length;
    f.service().configure(f.config);
    expect(f.calls.filter((call) => call.args[0] === 'secret')).toHaveLength(before);
    f.secrets[0].updated_at = 'external change';
    expect(() => f.service().configure(f.config)).toThrow('githubSecretsChanged');
  });
  it.each([
    { policies: [{ name: 'release', type: 'branch' }] }, { policies: [{ name: 'main', type: 'tag' }] },
    { policy: { protected_branches: true }, protected: false }, { policies: [] }, { policy: {} },
  ])('leaves incompatible existing branch restrictions intact %j', (settings) => {
    const f = fixture();
    Object.assign(f.remote, { exists: true }, settings);
    f.service().prepare(f.config);
    expect(() => f.service().configure(f.config)).toThrow('githubBranchPolicy');
    expect(f.calls.filter(({ args }) => ['secret', 'variable'].includes(args[0]) || args.includes('POST') || args.includes('PUT'))).toEqual([]);
  });
  it('sets only the first new environment policy and preserves that policy on retry', () => {
    const f = fixture();
    f.service().prepare(f.config); f.service().configure(f.config); f.service().configure(f.config);
    const writes = f.calls.filter(({ args }) => args.includes('POST') && args[5]?.endsWith('/deployment-branch-policies'));
    expect(writes).toHaveLength(1);
  });
  it('does not regenerate lost administrator credentials or adopt an unrelated environment', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    rmSync(join(f.directory, 'admin-credentials.env'));
    expect(() => f.service().configure(f.config)).toThrow('githubCredentialsMissing');
    f.variables.length = 0;
    expect(() => f.service().configure(f.config)).toThrow('githubEnvironmentInUse');
  });
  it('enables the workflow before pushing, resumes the same commit and avoids duplicate dispatch', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    expect(f.service().publish(f.config).status).toBe('queued');
    expect(f.remote.events).toEqual(['enable', 'push']);
    const commitCalls = f.calls.filter((call) => call.args.includes('commit')).length;
    expect(f.service().publish(f.config).status).toBe('queued');
    expect(f.remote.events.filter((event) => event === 'push')).toHaveLength(1);
    expect(f.calls.filter((call) => call.args.includes('commit'))).toHaveLength(commitCalls);
    f.remote.runs = [{ id: 42, head_sha: f.remote.head, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success', run_attempt: 1 }];
    f.remote.jobs = [{ name: 'publish / Publication / my-studio-production', conclusion: 'success', steps: [{ name: 'Publish the selected site', conclusion: 'success' }] }];
    expect(f.service().status(f.config).runId).toBe(42);
    expect(f.remote.events).not.toContain('dispatch');
    f.remote.jobs[0].steps[0].conclusion = 'skipped';
    expect(() => f.service().status(f.config)).toThrow('githubRunInvalid');
  });
  it('recovers a push that reached GitHub but lost its local receipt', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    const interrupted = createGitHubSetup({ root: f.root, directory: f.directory, env: f.env,
      run(executable, args, options) {
        const result = f.run(executable, args, options);
        if (args[0] === 'push') return { code: 1, stdout: '', stderr: 'Connection lost after acceptance' };
        return result;
      } });
    expect(() => interrupted.publish(f.config)).toThrow('githubNetwork');
    expect(JSON.parse(readFileSync(join(f.directory, 'github-state.json'), 'utf8')).pushedCommit).toBeUndefined();
    expect(f.service().publish(f.config).status).toBe('queued');
    expect(f.remote.events.filter((event) => event === 'push')).toHaveLength(1);
    expect(f.remote.events).not.toContain('dispatch');
    expect(JSON.parse(readFileSync(join(f.directory, 'github-state.json'), 'utf8')).pushedCommit).toBe(f.remote.head);
  });
  it.each(['Studio\nLumière', 'Studio\rLumière', 'Studio\0Lumière', '  ', 'A'.repeat(121)])('refuses an edited profile name %j before any remote write', (name) => {
    const f = fixture();
    f.service().prepare(f.config);
    const path = join(f.root, 'sites/my-studio/profile.json');
    writePublicJson(path, { ...JSON.parse(readFileSync(path, 'utf8')), name });
    expect(() => f.service().configure(f.config)).toThrow('profileNameInvalid');
    expect(() => f.service().prepare(f.config)).toThrow('profileNameInvalid');
    expect(f.calls.filter(({ args }) => ['variable', 'secret', 'push'].includes(args[0])
      || args.includes('POST') || args.includes('PUT'))).toEqual([]);
  });
  it.each(['unrelated', 'staged', 'advanced', 'profile', 'edited'])('prevents every remote write on a changed plan (%s)', (reason) => {
    const f = fixture();
    f.service().prepare(f.config);
    if (reason === 'unrelated') f.remote.changed.push('README.md');
    if (reason === 'staged') f.remote.stagedPaths = ['README.md'];
    if (reason === 'advanced') f.remote.head = 'd'.repeat(40);
    if (reason === 'profile') writeFileSync(join(f.root, 'sites/my-studio/profile.json'), '{}');
    if (reason === 'edited') {
      f.remote.changed.push('sites/my-studio/site.ts');
      f.service().prepare(f.config);
      writeFileSync(join(f.root, 'sites/my-studio/site.ts'), 'unapproved');
    }
    expect(() => f.service().configure(f.config)).toThrow();
    expect(f.calls.filter(({ args }) => ['variable', 'secret', 'push'].includes(args[0])
      || args.includes('POST') || args.includes('PUT'))).toEqual([]);
  });
  it('refuses unrelated changes and a remote branch that advanced', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    f.remote.changed.push('src/another-change.ts');
    expect(() => f.service().publish(f.config)).toThrow('githubUnrelatedChanges');
    expect(f.remote.staged).toEqual([]);
    f.remote.changed.pop(); f.remote.head = 'c'.repeat(40);
    expect(() => f.service().publish(f.config)).toThrow('githubRemoteChanged');
    expect(f.remote.events).not.toContain('push');
  });
  it('recovers an interrupted commit checkpoint without creating a second commit', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    const path = join(f.directory, 'github-state.json');
    const state = JSON.parse(readFileSync(path, 'utf8')); state.baseCommit = f.remote.head; state.reviewedTree = 't'.repeat(40);
    writePublicJson(path, state); f.remote.local = 'b'.repeat(40); f.remote.changed = [];
    f.service().publish(f.config);
    expect(f.calls.some((call) => call.args.includes('commit'))).toBe(false);
    expect(f.remote.events).toContain('push');
  });
  it('uses an explicit retry for failed runs and waits for the new attempt', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config); f.service().publish(f.config);
    f.remote.runs = [{ id: 42, head_sha: f.remote.head, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'failure', run_attempt: 1 }];
    expect(f.service().status(f.config).conclusion).toBe('failure');
    expect(f.remote.events).not.toContain('retry');
    expect(f.service().retry(f.config).status).toBe('queued');
    expect(f.service().status(f.config).status).toBe('queued');
    f.remote.runs[0].run_attempt = 2;
    expect(f.service().status(f.config).conclusion).toBe('failure');
  });
  it('prepares a real Git commit containing only the profile and deployment file', () => {
    const f = fixture();
    cpSync('public/brand', join(f.root, 'public/brand'), { recursive: true, filter: path => !path.endsWith('responsive') });
    const git = (...args) => {
      const result = spawnSync('git', args, { cwd: f.root, encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(0); return result.stdout.trim();
    };
    git('init', '-b', 'main');
    writeFileSync(join(f.root, '.gitignore'), '.artifacts/\n');
    git('add', '.gitignore', 'sites/studio', 'public/brand'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'Base');
    git('remote', 'add', 'origin', 'https://github.com/photographer/Cadrora.git');
    f.remote.head = git('rev-parse', 'HEAD');
    const mixedRunner = (executable, args, options) => {
      if (executable !== 'fake-git') return f.run(executable, args, options);
      if (args[0] === 'ls-remote') return { code: 0, stdout: `${f.remote.head}\trefs/heads/main`, stderr: '' };
      if (args[0] === 'push') { f.remote.head = git('rev-parse', 'HEAD'); return { code: 0, stdout: '', stderr: '' }; }
      const result = spawnSync('git', args, { cwd: f.root, encoding: 'utf8',
        env: options.indexFile ? { ...process.env, GIT_INDEX_FILE: options.indexFile } : process.env });
      return { code: result.status, stdout: result.stdout, stderr: result.stderr };
    };
    const service = createGitHubSetup({ root: f.root, directory: f.directory, env: f.env, run: mixedRunner });
    const exclude = join(f.root, '.git/info/exclude');
    const index = git('write-tree');
    for (const entry of ['theme.css', 'profile.json', 'site.ts', 'initial-settings.sql']) {
      writeFileSync(exclude, 'sites/my-studio/' + entry + '\n');
      expect(() => service.prepare(f.config)).toThrow('githubIncompleteProfile');
      expect(git('write-tree')).toBe(index);
    }
    const manifest = join(f.root, 'sites/my-studio/profile.json');
    const original = readFileSync(manifest, 'utf8');
    const profile = JSON.parse(original);
    const extraIcon = join(f.root, 'public/brand/new-mark.svg');
    writeFileSync(extraIcon, readFileSync(join(f.root, 'public/brand/studio-icon.svg')));
    profile.document.icon = '/brand/new-mark.svg';
    writePublicJson(manifest, profile);
    writeFileSync(exclude, 'public/brand/new-mark.svg\n');
    expect(() => service.prepare(f.config)).toThrow('githubIncompleteProfile');
    writeFileSync(manifest, original);
    const definition = join(f.root, 'sites/my-studio/site.ts');
    const source = readFileSync(definition, 'utf8');
    writeFileSync(definition, source.replace('logoUrl: null', "logoUrl: '/brand/new-mark.svg'"));
    expect(() => service.prepare(f.config)).toThrow('githubIncompleteProfile');
    expect(git('write-tree')).toBe(index);
    writeFileSync(definition, source);
    rmSync(extraIcon);
    writeFileSync(exclude, '');
    service.prepare(f.config);
    writeFileSync(exclude, 'sites/my-studio/theme.css\n');
    expect(() => service.configure(f.config)).toThrow('githubIncompleteProfile');
    expect(f.calls.filter(({ args }) => ['variable', 'secret', 'push'].includes(args[0])
      || args.includes('POST') || args.includes('PUT'))).toEqual([]);
    expect(git('write-tree')).toBe(index);
    writeFileSync(exclude, '');
    service.configure(f.config); service.publish(f.config);
    const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').split('\n');
    expect(files).toContain('.cadrora/deployments/my-studio.json');
    expect(files).toContain('sites/my-studio/site.ts');
    expect(files.every((file) => file.startsWith('sites/my-studio/') || file === '.cadrora/deployments/my-studio.json')).toBe(true);
    expect(git('status', '--porcelain')).toBe('');
    expect(existsSync(join(f.root, '.cadrora/deployments/my-studio.json'))).toBe(true);
    expect(resolve(f.root, 'sites/my-studio')).toContain(f.root);
  }, 30_000);
  it.each([403, 429, 422])('allows another explicit rerun after HTTP %i rejection', (code) => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config); f.service().publish(f.config);
    f.remote.runs = [{ id: 42, head_sha: f.remote.head, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'failure', run_attempt: 1 }];
    let refuse = true;
    const service = () => createGitHubSetup({ root: f.root, directory: f.directory, env: f.env, run(command, args, options) {
      if (refuse && args.some((argument) => argument.endsWith('/rerun-failed-jobs'))) return { code: 1, stdout: '', stderr: `HTTP ${code}` };
      return f.run(command, args, options);
    } });
    expect(() => service().retry(f.config)).toThrow();
    expect(service().status(f.config).status).toBe('completed');
    refuse = false;
    expect(service().retry(f.config).status).toBe('queued');
    expect(f.remote.events.filter((event) => event === 'retry')).toHaveLength(1);
  });
  it.each([true, false])('reconciles an ambiguous rerun without replaying it (accepted=%s)', (accepted) => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config); f.service().publish(f.config);
    f.remote.runs = [{ id: 42, head_sha: f.remote.head, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'failure', run_attempt: 1 }];
    let clock = 1000; let requests = 0;
    const service = () => createGitHubSetup({ root: f.root, directory: f.directory, env: f.env, now: () => clock,
      run(command, args, options) {
        if (args.some((argument) => argument.endsWith('/rerun-failed-jobs')) && ++requests === 1) {
          return { code: 1, stdout: '', stderr: 'HTTP 502: response lost' };
        }
        return f.run(command, args, options);
      } });
    expect(() => service().retry(f.config)).toThrow('githubProviderUnavailable');
    expect(service().status(f.config).status).toBe('queued');
    expect(service().retry(f.config).status).toBe('queued');
    expect(requests).toBe(1);
    if (accepted) { f.remote.runs[0].run_attempt = 2; f.remote.runs[0].status = 'in_progress'; }
    clock += 120_001;
    expect(service().status(f.config).status).toBe(accepted ? 'in_progress' : 'completed');
    if (!accepted) {
      expect(service().status(f.config).conclusion).toBe('rerun-unconfirmed');
      expect(service().retry(f.config).status).toBe('queued');
      expect(requests).toBe(2);
    } else expect(requests).toBe(1);
  });
  it('recovers a legacy pending rerun with no request timestamp', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config); f.service().publish(f.config);
    f.remote.runs = [{ id: 42, head_sha: f.remote.head, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'failure', run_attempt: 1 }];
    const path = join(f.directory, 'github-state.json');
    writePublicJson(path, { ...JSON.parse(readFileSync(path, 'utf8')), runId: 42, expectedRunAttempt: 2 });
    expect(f.service().status(f.config).conclusion).toBe('rerun-unconfirmed');
    expect(f.service().retry(f.config).status).toBe('queued');
  });
  it.each(['CLOUDFLARE_API_TOKEN', 'TURNSTILE_SECRET_KEY', 'VITE_TURNSTILE_SITE_KEY'])('refreshes changed %s and waits for its own new attempt', (key) => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config); f.service().publish(f.config);
    const credentials = readFileSync(join(f.directory, 'admin-credentials.env'), 'utf8');
    f.remote.runs = [{ id: 42, head_sha: f.remote.head, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success', run_attempt: 1 }];
    f.remote.jobs = [{ name: 'Publication / my-studio-production', conclusion: 'success', steps: [{ name: 'Publish the selected site', conclusion: 'success' }] }];
    expect(f.service().settings(f.config).changed).toBe(false);
    const before = f.calls.length;
    f.env[key] = 'new-key-value-for-test';
    expect(f.service().settings(f.config).changed).toBe(true);
    expect(f.calls.slice(before).every(({ args }) => args.includes('GET'))).toBe(true);
    // Simulate a process ending after configuration, before requesting publication.
    f.service().configure(f.config);
    expect(f.calls.slice(before).filter(({ args }) => args[0] === 'secret').map(({ args }) => args[2]))
      .toEqual(key === 'VITE_TURNSTILE_SITE_KEY' ? [] : [key]);
    if (key === 'VITE_TURNSTILE_SITE_KEY') expect(f.variables.find((item) => item.name === key).value).toBe(f.env[key]);
    else expect(f.secretValues.get(key)).toBe(f.env[key]);
    expect(f.service().settings(f.config).changed).toBe(true);
    expect(f.service().refresh(f.config).status).toBe('queued');
    expect(f.remote.events.filter((event) => event === 'dispatch')).toHaveLength(1);
    expect(f.service().refresh(f.config).status).toBe('queued');
    expect(f.remote.events.filter((event) => event === 'dispatch')).toHaveLength(1);
    f.remote.runs.unshift({ ...f.remote.runs[0], id: 43, event: 'workflow_dispatch',
      display_title: 'Cadrora / ' + f.config.environment + ' / ' + f.remote.dispatch.inputs.request_id });
    expect(f.service().status(f.config).conclusion).toBe('success');
    expect(f.service().settings(f.config).changed).toBe(false);
    expect(readFileSync(join(f.directory, 'admin-credentials.env'), 'utf8')).toBe(credentials);
    expect(f.remote.events.filter((event) => event === 'push')).toHaveLength(1);
  });
  it.each([false, true])('dispatches current synced HEAD after 31 days, even if the run expired=%s', (expired) => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config); f.service().publish(f.config);
    f.remote.runs = [{ id: 42, head_sha: f.remote.head, head_branch: 'main', event: 'push', status: 'completed',
      created_at: '2026-01-01T12:00:00Z', conclusion: 'success', run_attempt: 1 }];
    f.remote.jobs = [{ name: 'Publication / my-studio-production', conclusion: 'success',
      steps: [{ name: 'Publish the selected site', conclusion: 'success' }] }];
    expect(f.service().status(f.config).runId).toBe(42);
    f.remote.head = f.remote.local = 'd'.repeat(40);
    if (expired) f.remote.runs = [];
    f.env.CLOUDFLARE_API_TOKEN = 'replacement-token';
    const latest = f.service().refresh(f.config);
    expect(latest).toMatchObject({ status: 'queued', commit: f.remote.head });
    expect(f.remote.dispatch).toMatchObject({ ref: 'main', inputs: { environment: f.config.environment } });
    expect(f.remote.events).toEqual(['enable', 'push', 'dispatch']);
  });
  it('discards a wrong saved run and selects the matching target on the same commit', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config); f.service().publish(f.config);
    const path = join(f.directory, 'github-state.json');
    writePublicJson(path, { ...JSON.parse(readFileSync(path, 'utf8')), runId: 41 });
    const run = { head_sha: f.remote.head, head_branch: 'main', status: 'completed', conclusion: 'success', run_attempt: 1 };
    f.remote.runs = [{ ...run, id: 41, event: 'workflow_dispatch' }, { ...run, id: 42, event: 'push' }];
    f.remote.runJobs = {
      41: [{ name: 'Publication / second-studio' }],
      42: [{ name: 'Publication / my-studio-production', conclusion: 'success', steps: [{ name: 'Publish the selected site', conclusion: 'success' }] }],
    };
    expect(f.service().status(f.config).runId).toBe(42);
    expect(JSON.parse(readFileSync(path, 'utf8')).runId).toBe(42);
  });
  it('links to the selected matrix job and never retries sibling sites', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config); f.service().publish(f.config);
    f.remote.runs = [{ id: 42, head_sha: f.remote.head, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'failure', run_attempt: 1 }];
    f.remote.jobs = [
      { id: 181, name: 'publish (other-site) / Publication / other-site', conclusion: 'failure' },
      { id: 182, name: 'publish (my-studio-production) / Publication / my-studio-production',
        conclusion: 'success', steps: [{ name: 'Publish the selected site', conclusion: 'success' }] },
    ];
    const status = f.service().status(f.config);
    expect(status.conclusion).toBe('success');
    expect(status.url).toBe('https://github.com/photographer/Cadrora/actions/runs/42/job/182');
    f.remote.jobs[1].conclusion = 'failure';
    expect(f.service().retry(f.config).status).toBe('queued');
    expect(f.remote.dispatch.inputs.environment).toBe(f.config.environment);
    expect(f.remote.events).not.toContain('retry');
  });
  it('waits for an active run and refuses key refresh if the remote branch has advanced', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config); f.service().publish(f.config);
    f.remote.runs = [{ id: 42, head_sha: f.remote.head, head_branch: 'main', event: 'push', status: 'in_progress', run_attempt: 1 }];
    f.env.CLOUDFLARE_API_TOKEN = 'replacement-token';
    const writes = () => f.calls.filter((call) => ['secret', 'variable'].includes(call.args[0])).length;
    const before = writes();
    expect(f.service().refresh(f.config).status).toBe('in_progress');
    expect(writes()).toBe(before);
    f.remote.runs[0].status = 'completed'; f.remote.runs[0].conclusion = 'failure';
    f.remote.head = 'c'.repeat(40);
    expect(() => f.service().refresh(f.config)).toThrow('githubRemoteChanged');
    expect(writes()).toBe(before);
    expect(f.remote.events).not.toContain('refresh');
  });
  it('resumes a key refresh interrupted halfway through writing secrets', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config); f.service().publish(f.config);
    f.env.CLOUDFLARE_API_TOKEN = 'replacement-token';
    f.env.TURNSTILE_SECRET_KEY = 'replacement-turnstile-key';
    const before = f.calls.length;
    const interrupted = createGitHubSetup({ root: f.root, directory: f.directory, env: f.env, run(command, args, options) {
      if (args[0] === 'secret' && args[2] === 'TURNSTILE_SECRET_KEY') return { code: 1, stderr: 'HTTP 502', stdout: '' };
      return f.run(command, args, options);
    } });
    expect(() => interrupted.configure(f.config)).toThrow('githubProviderUnavailable');
    expect(f.service().settings(f.config).changed).toBe(true);
    f.service().configure(f.config);
    expect(f.secretValues.get('CLOUDFLARE_API_TOKEN')).toBe('replacement-token');
    expect(f.calls.slice(before).filter(({ args }) => args[0] === 'secret').map(({ args }) => args[2]))
      .toEqual(['CLOUDFLARE_API_TOKEN', 'TURNSTILE_SECRET_KEY']);
    expect(f.service().settings(f.config).changed).toBe(true);
    expect(JSON.parse(readFileSync(join(f.directory, 'github-state.json'), 'utf8')).configuringSignature).toBeUndefined();
  });
  it.each(['changed', 'removed'])('detects an externally %s admin key even while replacing Cloudflare', (mode) => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    const admin = f.secrets.find((item) => item.name === 'AUTH_PEPPER');
    if (mode === 'removed') f.secrets.splice(f.secrets.indexOf(admin), 1);
    else admin.updated_at = '2026-12-04T01:00:00Z';
    f.env.CLOUDFLARE_API_TOKEN = 'replacement-token';
    const before = f.calls.length;
    expect(() => f.service().settings(f.config)).toThrow('githubSecretsChanged');
    expect(() => f.service().configure(f.config)).toThrow('githubSecretsChanged');
    expect(f.calls.slice(before).some(({ args }) => ['secret', 'variable'].includes(args[0]))).toBe(false);
  });
  it.each(['changed', 'removed', 'malformed', 'same-as-local'])('blocks a %s remote public Turnstile key before changing the API token', (mode) => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    const key = f.variables.find(({ name }) => name === 'VITE_TURNSTILE_SITE_KEY');
    key.value = 'externally-changed-key';
    if (mode === 'removed') f.variables.splice(f.variables.indexOf(key), 1);
    if (mode === 'malformed') delete key.value;
    if (mode === 'same-as-local') f.env.VITE_TURNSTILE_SITE_KEY = key.value;
    f.env.CLOUDFLARE_API_TOKEN = 'replacement-token';
    const before = f.calls.length;
    expect(() => f.service().settings(f.config)).toThrow('githubSiteKeyChanged');
    expect(() => f.service().configure(f.config)).toThrow('githubSiteKeyChanged');
    expect(f.calls.slice(before).filter(({ args }) => ['secret', 'variable', 'push'].includes(args[0])
      || args.includes('POST') || args.includes('PUT'))).toEqual([]);
  });
  it('refuses a different, unclaimed public key during initial setup', () => {
    const f = fixture(); f.service().prepare(f.config);
    f.remote.exists = true;
    f.variables.push({ name: 'VITE_TURNSTILE_SITE_KEY', value: 'another-studio-public-key' });
    expect(() => f.service().configure(f.config)).toThrow('githubSiteKeyChanged');
    expect(f.calls.some(({ args }) => ['variable', 'secret'].includes(args[0]))).toBe(false);
  });
  it.each(['accepted', 'refused', 'contradictory'])('reconciles an interrupted Turnstile pair change with a %s public write', (mode) => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    f.env.VITE_TURNSTILE_SITE_KEY = 'new-studio-public-key';
    f.env.TURNSTILE_SECRET_KEY = 'new-studio-private-key';
    const before = f.calls.length;
    const interrupted = createGitHubSetup({ root: f.root, directory: f.directory, env: f.env, run(command, args, options) {
      if (args[0] === 'variable' && args[2] === 'VITE_TURNSTILE_SITE_KEY') {
        if (mode !== 'refused') f.run(command, args, options);
        return { code: 1, stderr: 'HTTP 502', stdout: '' };
      }
      return f.run(command, args, options);
    } });
    expect(() => interrupted.configure(f.config)).toThrow('githubProviderUnavailable');
    const publicKey = f.variables.find(({ name }) => name === 'VITE_TURNSTILE_SITE_KEY');
    if (mode === 'contradictory') {
      publicKey.value = 'third-unexpected-value';
      expect(() => f.service().configure(f.config)).toThrow('githubSiteKeyChanged');
      expect(f.calls.slice(before).some(({ args }) => args[0] === 'secret')).toBe(false);
      return;
    }
    expect(f.service().settings(f.config).changed).toBe(true);
    f.service().configure(f.config);
    expect(f.service().settings(f.config).changed).toBe(false);
    expect(publicKey.value).toBe(f.env.VITE_TURNSTILE_SITE_KEY);
    expect(f.secretValues.get('TURNSTILE_SECRET_KEY')).toBe(f.env.TURNSTILE_SECRET_KEY);
    expect(f.calls.slice(before).filter(({ args }) => ['variable', 'secret'].includes(args[0])).map(({ args }) => args[2]))
      .toEqual(['VITE_TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY']);
    const state = readFileSync(join(f.directory, 'github-state.json'), 'utf8');
    expect(state).not.toContain(f.env.TURNSTILE_SECRET_KEY);
    expect(JSON.parse(state).pendingSiteKey).toBeUndefined();
  });
  it('migrates a legacy checkpoint before changing an expired Cloudflare token and publishes the current commit', () => {
    const f = legacySetup();
    const original = new Map(f.secretValues);
    expect(f.service().settings(f.config).changed).toBe(false);
    const saved = readFileSync(f.path, 'utf8');
    expect(Object.keys(JSON.parse(saved).fingerprints).sort()).toEqual([...original.keys()].sort());
    expect(JSON.parse(saved).siteKeyFingerprint).toMatch(/^[a-f0-9]{64}$/u);
    for (const value of original.values()) expect(saved).not.toContain(value);
    expect(f.calls.every(({ args }) => args[0] === 'api' && args.includes('GET'))).toBe(true);
    f.env.CLOUDFLARE_API_TOKEN = 'new-token';
    expect(f.service().settings(f.config).keys).toEqual(['CLOUDFLARE_API_TOKEN']);
    expect(f.service().refresh(f.config)).toMatchObject({ status: 'queued', commit: f.remote.head });
    expect(f.calls.filter(({ args }) => ['variable', 'secret', 'push'].includes(args[0]) || args.includes('PUT'))
      .map(({ args }) => args.slice(0, 3))).toEqual([['secret', 'set', 'CLOUDFLARE_API_TOKEN']]);
    original.set('CLOUDFLARE_API_TOKEN', f.env.CLOUDFLARE_API_TOKEN);
    expect(f.secretValues).toEqual(original);
    expect(f.remote.dispatch.inputs.environment).toBe(f.config.environment);
  });
  it.each(['old token', 'secret date', 'site key', 'missing receipt'])('refuses legacy migration on a changed %s', (change) => {
    const f = legacySetup();
    if (change === 'old token') f.env.CLOUDFLARE_API_TOKEN = 'changed-before-reconciliation';
    if (change === 'secret date') f.secrets[0].updated_at = '2026-12-04T12:00:00Z';
    if (change === 'site key') f.variables.find(({ name }) => name === 'VITE_TURNSTILE_SITE_KEY').value = 'changed-remote-key';
    if (change === 'missing receipt') {
      const state = JSON.parse(readFileSync(f.path, 'utf8'));
      delete state.secretDates[f.secrets.pop().name];
      writePublicJson(f.path, state);
    }
    const original = readFileSync(f.path, 'utf8');
    expect(() => f.service().settings(f.config)).toThrow(/github(?:LegacyKeys|SecretsChanged|SiteKeyChanged)/u);
    expect(readFileSync(f.path, 'utf8')).toBe(original);
    expect(f.calls.every(({ args }) => args[0] === 'api' && args.includes('GET'))).toBe(true);
  });
  it.each(['actions', 'gate'])('never enables a disabled %s setting during legacy token rotation', (setting) => {
    const f = legacySetup();
    f.service().settings(f.config);
    if (setting === 'actions') f.remote.actionsEnabled = false;
    else f.remote.deployEnabled = 'false';
    f.env.CLOUDFLARE_API_TOKEN = 'new-token';
    expect(() => f.service().refresh(f.config)).toThrow('githubDeploymentDisabled');
    expect(f.calls.filter(({ args }) => ['variable', 'secret', 'push'].includes(args[0]) ||
      args.includes('PUT') || args.includes('POST'))).toEqual([]);
  });
  it('upgrades a matching legacy public key checkpoint and then permits a deliberate pair change', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    const path = join(f.directory, 'github-state.json');
    const state = JSON.parse(readFileSync(path, 'utf8'));
    delete state.siteKeyFingerprint;
    writePublicJson(path, state);
    const before = f.calls.length;
    expect(f.service().settings(f.config).changed).toBe(false);
    expect(JSON.parse(readFileSync(path, 'utf8')).siteKeyFingerprint).toMatch(/^[a-f0-9]{64}$/u);
    f.env.VITE_TURNSTILE_SITE_KEY = 'reviewed-new-key';
    f.env.TURNSTILE_SECRET_KEY = 'reviewed-new-private-key';
    f.service().configure(f.config);
    expect(f.calls.slice(before).filter(({ args }) => ['variable', 'secret'].includes(args[0])).map(({ args }) => args[2]))
      .toEqual(['VITE_TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY']);
  });
  it('rejects ambiguous writes before resuming a partial key update', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    f.env.CLOUDFLARE_API_TOKEN = 'replacement-token';
    const interrupted = createGitHubSetup({ root: f.root, directory: f.directory, env: f.env, run(command, args, options) {
      const response = f.run(command, args, options);
      if (args[0] === 'secret') {
        f.secrets.find((item) => item.name === args[2]).updated_at = '2026-12-04T01:00:00Z';
        return { code: 1, stderr: 'HTTP 502', stdout: '' };
      }
      return response;
    } });
    expect(() => interrupted.configure(f.config)).toThrow('githubProviderUnavailable');
    expect(() => f.service().configure(f.config)).toThrow('githubSecretsChanged');
  });
  it('commits deletions and renames inside an existing profile using real Git', () => {
    const f = fixture();
    cpSync('public/brand', join(f.root, 'public/brand'), { recursive: true, filter: path => !path.endsWith('responsive') });
    const git = (...args) => {
      const result = spawnSync('git', args, { cwd: f.root, encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(0); return result.stdout.trim();
    };
    git('init', '-b', 'main'); writeFileSync(join(f.root, '.gitignore'), '.artifacts/\n');
    writeFileSync(join(f.root, 'sites/my-studio/photo ancienne.txt'), 'fixture photo');
    git('add', '.'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'Base');
    git('remote', 'add', 'origin', 'https://github.com/photographer/Cadrora.git');
    f.remote.head = git('rev-parse', 'HEAD');
    const service = createGitHubSetup({ root: f.root, directory: f.directory, env: f.env,
      run(command, args, options) {
        if (command !== 'fake-git') return f.run(command, args, options);
        if (args[0] === 'ls-remote') return { code: 0, stdout: f.remote.head, stderr: '' };
        if (args[0] === 'push') { f.remote.head = git('rev-parse', 'HEAD'); return { code: 0, stdout: '', stderr: '' }; }
        const result = spawnSync('git', args, { cwd: f.root, encoding: 'utf8',
          env: options.indexFile ? { ...process.env, GIT_INDEX_FILE: options.indexFile } : process.env });
        return { code: result.status, stdout: result.stdout, stderr: result.stderr };
      } });
    rmSync(join(f.root, 'sites/my-studio/README.md'));
    renameSync(join(f.root, 'sites/my-studio/photo ancienne.txt'), join(f.root, 'sites/my-studio/photo été.txt'));
    const preview = service.prepare(f.config);
    expect(preview.files).toContain('D  sites/my-studio/README.md');
    expect(preview.files).toContain('D  sites/my-studio/photo ancienne.txt');
    expect(preview.files).toContain('A  sites/my-studio/photo été.txt');
    expect(preview.files).not.toContain('M  sites/my-studio/theme.css');
    service.configure(f.config);
    service.publish(f.config);
    expect(git('status', '--porcelain')).toBe('');
    const changes = git('diff-tree', '--no-commit-id', '--name-status', '--no-renames', '-z', '-r', 'HEAD');
    expect(changes).toContain('D\0sites/my-studio/README.md');
    expect(changes).toContain('D\0sites/my-studio/photo ancienne.txt');
    expect(changes).toContain('A\0sites/my-studio/photo été.txt');
  }, 30_000);
  it('still rejects private files and symbolic links in the selected profile', () => {
    const f = fixture(); f.service().prepare(f.config); f.service().configure(f.config);
    writeFileSync(join(f.root, 'sites/my-studio/private.pem'), 'not a real key');
    expect(() => f.service().publish(f.config)).toThrow('githubUnsafeFiles');
    rmSync(join(f.root, 'sites/my-studio/private.pem'));
    symlinkSync(join(f.root, 'sites/studio'), join(f.root, 'sites/my-studio/linked'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => f.service().publish(f.config)).toThrow('profileInvalid');
    expect(f.remote.events).not.toContain('push');
  });
});
