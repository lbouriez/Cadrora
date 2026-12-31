import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { availableProfiles, createStudioProfile } from './siteProfile.mjs';
import { readDeployments, setupCommitMessage, validateDeployment, workflowFile } from './deploymentConfig.mjs';
import { validateSavedCredentials, validateTurnstileKeys } from './instancePreflight.mjs';
import { assertSiteTarget, readInitialSettings } from '../instances/instanceConfig.mjs';
import { listSiteProfiles, loadSiteProfile } from '../sites/loadProfile.mjs';
import { credentialSignature, planSecrets, planSiteKey, siteKeyVariable, writeSecrets } from './githubSecrets.mjs';
import { gitReview, publicationScope, publicationTree } from './gitPublication.mjs';
import { githubFailure } from './githubDiagnostics.mjs';

export function writePublicJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  renameSync(temporary, path);
}

export function githubRepository(remote) {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/u.exec(remote.trim());
  if (!match || match[1].toLowerCase() === 'lbouriez/cadrora') throw new Error('githubForkRequired');
  return match[1];
}

export function nativeRunner(command, args, options) {
  const environment = { ...process.env, GH_PROMPT_DISABLED: '1', GH_DEBUG: '', GIT_TERMINAL_PROMPT: '0' };
  for (const name of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_KEY', 'ADMIN_SECRET_HASH', 'AUTH_PEPPER', 'TURNSTILE_SECRET_KEY']) delete environment[name];
  if (options.indexFile) environment.GIT_INDEX_FILE = options.indexFile;
  if (['ls-remote', 'push'].includes(args[0])) {
    // Reset inherited helpers for this command and github.com only. Nothing
    // is written to the user's Git configuration.
    Object.assign(environment, { GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'credential.https://github.com.helper', GIT_CONFIG_VALUE_0: '',
      GIT_CONFIG_KEY_1: 'credential.https://github.com.helper', GIT_CONFIG_VALUE_1: '!gh auth git-credential' });
  }
  const result = spawnSync(command, args, { cwd: options.root, encoding: 'utf8', windowsHide: true,
    input: options.input, timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
    env: environment });
  return { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '', errorCode: result.error?.code };
}

export function createGitHubSetup({ root, directory, run = nativeRunner, env = process.env, now = Date.now }) {
  const ghPath = env.CADRORA_GH_EXE || 'gh';
  const gitPath = env.CADRORA_GIT_EXE || 'git';
  const statePath = join(directory, 'github-state.json');
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
  const save = () => writePublicJson(statePath, state);
  function complete(step) {
    state.completed ??= [];
    if (!state.completed.includes(step)) state.completed.push(step);
    save();
  }
  function inventory(path, key) {
    const result = api(path + '/' + key + '?per_page=100');
    const items = result?.[key];
    if (!Array.isArray(items) || (result.total_count !== undefined && result.total_count !== items.length)
      || items.some((item) => typeof item?.name !== 'string') || new Set(items.map((item) => item.name)).size !== items.length) {
      throw new Error('githubSettingsUnverified');
    }
    return items;
  }
  function command(executable, args, input, failure = 'githubCommandFailed', indexFile) {
    const result = run(executable, args, { root, input, indexFile });
    if (result.code !== 0) {
      const verb = args[0] === '-c' ? 'commit' : args[0];
      const operation = executable === gitPath ? `git.${verb}` : executable === ghPath ? `github.${verb}` : 'credentials.generate';
      throw githubFailure({ result, operation, directory, environment: { ...process.env, ...env }, fallback: failure });
    }
    return args.includes('-z') ? result.stdout : result.stdout.trim();
  }
  const git = (...args) => command(gitPath, args, undefined, 'githubGitFailed');
  const withIndex = (path) => (...args) => command(gitPath, args, undefined, 'githubGitFailed', path);
  const gh = (...args) => command(ghPath, args);
  function api(path, method = 'GET', body, optional = false) {
    const args = ['api', '--hostname', 'github.com', '--method', method, path];
    if (body !== undefined) args.push('--input', '-');
    const result = run(ghPath, args, { root, input: body === undefined ? undefined : JSON.stringify(body) });
    if (result.code !== 0) {
      if (optional && /HTTP 404/u.test(result.stderr)) return null;
      throw githubFailure({ result, operation: `github.api.${method}`, directory, environment: { ...process.env, ...env } });
    }
    return result.stdout.trim() ? JSON.parse(result.stdout) : null;
  }
  function inspect() {
    // Git expands Windows short names (e.g. RUNNER~1). Compare actual directories,
    // including junction aliases, while still rejecting a different checkout.
    const checkout = realpathSync.native(resolve(git('rev-parse', '--show-toplevel')));
    const expected = realpathSync.native(resolve(root));
    if ((process.platform === 'win32' ? checkout.toLowerCase() !== expected.toLowerCase() : checkout !== expected)) throw new Error('githubCheckoutRequired');
    const repository = githubRepository(git('remote', 'get-url', 'origin'));
    const info = JSON.parse(gh('repo', 'view', repository, '--json', 'nameWithOwner,isFork,viewerPermission,defaultBranchRef'));
    if (!info.isFork || info.nameWithOwner.toLowerCase() !== repository.toLowerCase()) throw new Error('githubForkRequired');
    if (info.viewerPermission !== 'ADMIN') throw new Error('githubPermissions');
    const branch = git('branch', '--show-current');
    git('check-ref-format', '--branch', branch);
    if (!branch) throw new Error('githubCheckoutRequired');
    return { repository: info.nameWithOwner, branch, profiles: availableProfiles(root) };
  }
  function bind(config) {
    config = validateDeployment(config);
    const profile = loadSiteProfile(config.profile, root);
    try { readInitialSettings(profile, root); } catch { throw new Error('profileSettingsInvalid'); }
    assertSiteTarget(profile, config, false, listSiteProfiles(root));
    const current = inspect();
    if (current.repository !== config.repository || current.branch !== config.branch) throw new Error('githubTargetChanged');
    const identity = JSON.stringify(config);
    if (state.identity && state.identity !== identity) throw new Error('githubTargetChanged');
    const scope = publicationScope(root, config);
    state.identity = identity;
    save();
    return scope;
  }
  function prepare(config) {
    config = validateDeployment(config);
    const scope = bind(config);
    for (const old of readDeployments(root)) {
      if (old.instance === config.instance && JSON.stringify(old) !== JSON.stringify(config)) throw new Error('githubTargetChanged');
      if (old.instance !== config.instance && (old.environment === config.environment || old.hostname === config.hostname)) throw new Error('githubConfigConflict');
    }
    if (!existsSync(join(root, scope[0]))) writePublicJson(join(root, scope[0]), config);
    const plan = review(config, scope, true);
    state.artifactVersion = 1; save();
    return { config, files: plan.files, commit: plan.head, completed: state.completed ?? [] };
  }
  function desiredVariables(config) {
    validateTurnstileKeys(env);
    const desired = { CADRORA_SITE: config.profile, CADRORA_INSTANCE: config.instance, CADRORA_HOSTNAME: config.hostname,
      CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID, VITE_TURNSTILE_SITE_KEY: env.VITE_TURNSTILE_SITE_KEY };
    if (config.faceSearch !== undefined) desired.CADRORA_FACE_SEARCH = String(config.faceSearch);
    if (!/^[a-f0-9]{32}$/u.test(desired.CLOUDFLARE_ACCOUNT_ID ?? '') || !/^[A-Za-z0-9_-]{10,100}$/u.test(desired.VITE_TURNSTILE_SITE_KEY ?? '')
      || !env.CLOUDFLARE_API_TOKEN || !env.TURNSTILE_SECRET_KEY) throw new Error('githubSecretsMissing');
    return desired;
  }
  function credentialSettings(config) {
    const path = join(directory, 'admin-credentials.env');
    if (!existsSync(path)) throw new Error('githubCredentialsMissing');
    const credentials = validateSavedCredentials(readFileSync(path, 'utf8'));
    const desired = desiredVariables(config);
    const secrets = { CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN, ADMIN_SECRET_HASH: credentials.adminHash,
      AUTH_PEPPER: credentials.authPepper, TURNSTILE_SECRET_KEY: env.TURNSTILE_SECRET_KEY };
    return { desired, secrets, signature: credentialSignature(desired, secrets) };
  }
  function settings(config) {
    config = validateDeployment(config);
    if (state.identity !== JSON.stringify(config)) throw new Error('githubTargetChanged');
    const credentials = credentialSettings(config);
    const path = 'repos/' + config.repository + '/environments/' + config.environment;
    const plan = planSecrets(state, credentials, inventory(path, 'secrets'));
    const siteKey = planSiteKey(state, credentials, inventory(path, 'variables'));
    if (state.fingerprints) save();
    return { changed: credentials.signature !== state.secretSignature || Boolean(state.refreshRequired) || siteKey.changed,
      keys: siteKey.changed ? [...plan.changed, siteKeyVariable] : plan.changed };
  }
  function checkPolicy(base, environmentPath, config, policy) {
    if (policy === null) return; // GitHub explicitly allows all branches.
    if (policy?.protected_branches === true && !policy.custom_branch_policies) {
      const branch = api(base + '/branches/' + encodeURIComponent(config.branch));
      if (branch?.protected === true) return;
    } else if (policy?.custom_branch_policies === true && !policy.protected_branches) {
      const policies = api(environmentPath + '/deployment-branch-policies?per_page=100').branch_policies;
      if (Array.isArray(policies) && policies.some((item) => item.type === 'branch' && item.name === config.branch)) return;
    }
    // Do not expand an existing environment's branch/tag allow-list. Unknown
    // patterns require review by its administrator, including empty policies.
    throw new Error('githubBranchPolicy');
  }
  function configure(config) {
    config = validateDeployment(config);
    const scope = bind(config);
    review(config, scope);
    const base = `repos/${config.repository}`;
    const environmentPath = `${base}/environments/${config.environment}`;
    const existing = api(environmentPath, 'GET', undefined, true);
    if (existing) checkPolicy(base, environmentPath, config, existing.deployment_branch_policy);
    const readVariables = () => inventory(environmentPath, 'variables');
    const variables = existing ? readVariables() : [];
    const read = () => inventory(environmentPath, 'secrets');
    const secretList = existing ? read() : [];
    const oldVariables = Object.fromEntries(variables.map((item) => [item.name, item.value]));
    const desired = desiredVariables(config);
    // A legacy descriptor may have been committed before a Worker existed.
    // An explicit opt-out is safe to persist outside the original checkpoint.
    if (config.faceSearch === undefined && (env.CADRORA_FACE_SEARCH === 'false' || oldVariables.CADRORA_FACE_SEARCH === 'false')) {
      desired.CADRORA_FACE_SEARCH = 'false';
    }
    for (const key of ['CADRORA_SITE', 'CADRORA_INSTANCE', 'CADRORA_HOSTNAME', 'CLOUDFLARE_ACCOUNT_ID', 'CADRORA_FACE_SEARCH']) {
      if (oldVariables[key] && oldVariables[key] !== desired[key]) throw new Error('githubTargetChanged');
    }
    if (secretList.length && !oldVariables.CADRORA_INSTANCE) throw new Error('githubEnvironmentInUse');
    const credentialsPath = join(directory, 'admin-credentials.env');
    if (!existsSync(credentialsPath)) {
      if (secretList.some((item) => ['ADMIN_SECRET_HASH', 'AUTH_PEPPER'].includes(item.name))) throw new Error('githubCredentialsMissing');
      command(process.execPath, ['scripts/setup/adminCredentials.mjs', '--output', credentialsPath]);
    }
    const credentials = credentialSettings(config);
    const { signature } = credentials;
    planSecrets(state, credentials, secretList);
    planSiteKey(state, credentials, variables);
    const permissions = api(base + '/actions/permissions');
    if (typeof permissions?.enabled !== 'boolean') throw new Error('githubPermissions');
    // A token update must not enable Actions or reopen a disabled release
    // gate, including on old checkpoints without the deployEnabled field.
    if (state.pushedCommit && (!permissions.enabled ||
      api(base + '/actions/variables/CADRORA_DEPLOY_ENABLED', 'GET', undefined, true)?.value !== 'true')) {
      throw new Error('githubDeploymentDisabled');
    }
    if (!existing) {
      const policy = { protected_branches: false, custom_branch_policies: true };
      api(environmentPath, 'PUT', { deployment_branch_policy: policy });
      api(environmentPath + '/deployment-branch-policies', 'POST', { name: config.branch, type: 'branch' });
      checkPolicy(base, environmentPath, config, policy);
      complete('environment/' + config.environment);
    }
    // Persist intent before the first variable/secret write. A restart after
    // partial configuration still knows that a new publication is required.
    if (state.pushedCommit && state.secretSignature !== signature) state.refreshRequired = true;
    state.configuringSignature = signature; save();
    const setVariable = (name, value) => gh('variable', 'set', name, '--repo', config.repository, '--env', config.environment, '--body', value);
    for (const [name, value] of Object.entries(desired)) {
      if (name !== siteKeyVariable && oldVariables[name] !== value) {
        setVariable(name, value);
        complete('variable/' + name);
      }
    }
    const siteKey = planSiteKey(state, credentials, readVariables());
    if (siteKey.changed) {
      state.pendingSiteKey = siteKey.requested;
      save();
      setVariable(siteKeyVariable, desired[siteKeyVariable]);
      if (planSiteKey(state, credentials, readVariables()).changed) throw new Error('githubSettingsUnverified');
      complete('variable/' + siteKeyVariable);
    }
    writeSecrets({ state, credentials, list: secretList, read, save, complete,
      write: (name, value) => command(ghPath, ['secret', 'set', name, '--repo', config.repository, '--env', config.environment], value) });
    const checkedVariables = readVariables();
    if (Object.entries(desired).some(([name, value]) => !checkedVariables.some((item) => item.name === name && item.value === value))) {
      throw new Error('githubSettingsUnverified');
    }
    state.secretSignature = signature;
    delete state.configuringSignature;
    save();
    if (!permissions.enabled) {
      api(base + '/actions/permissions', 'PUT', { enabled: true });
      complete('actions');
    }
    if (!state.pushedCommit && !state.deployEnabled) {
      gh('variable', 'set', 'CADRORA_DEPLOY_ENABLED', '--repo', config.repository, '--body', 'true');
      state.deployEnabled = true;
      complete('variable/CADRORA_DEPLOY_ENABLED');
    }
    return { configured: true };
  }
  function remoteHead(config) {
    const value = git('ls-remote', `https://github.com/${config.repository}.git`, `refs/heads/${config.branch}`).split(/\s/u)[0];
    if (!/^[a-f0-9]{40}$/u.test(value)) throw new Error('githubRemoteChanged');
    return value;
  }
  function review(config, scope, preparePlan = false) {
    const descriptor = readDeployments(root).find((item) => item.instance === config.instance);
    if (JSON.stringify(descriptor) !== JSON.stringify(config)) throw new Error('githubConfigConflict');
    const { files, signature } = gitReview(root, git, scope);
    const head = git('rev-parse', 'HEAD');
    const tree = publicationTree(root, directory, git, withIndex, scope, config, files.length > 0);
    const remote = remoteHead(config);
    if (state.pushedCommit) {
      if (head !== remote) throw new Error('githubRemoteChanged');
      if (files.length) throw new Error('githubFilesChanged');
    } else if (state.commit || (state.reviewedTree && head !== state.baseCommit)) {
      // The process may have stopped between committing and saving its SHA.
      if ((state.commit && head !== state.commit) || (remote !== state.baseCommit && remote !== head)
        || (head !== state.baseCommit && (git('rev-parse', 'HEAD^') !== state.baseCommit
          || git('log', '-1', '--format=%B').replaceAll('\r\n', '\n') !== setupCommitMessage(config)
          || (state.reviewedTree && git('rev-parse', 'HEAD^{tree}') !== state.reviewedTree)))) throw new Error('githubRemoteChanged');
      if (files.length) throw new Error('githubFilesChanged');
      state.commit = head; save();
    } else {
      if (head !== remote || (!preparePlan && head !== state.baseCommit)) throw new Error('githubRemoteChanged');
      if (!preparePlan && (state.review !== signature || state.approvedTree !== tree)) throw new Error('githubFilesChanged');
      if (preparePlan) {
        state.baseCommit = head; state.review = signature; state.approvedTree = tree; save();
      }
    }
    return { head, remote, files };
  }
  function publish(config) {
    config = validateDeployment(config);
    const scope = bind(config);
    if (!state.secretSignature) throw new Error('githubSecretsMissing');
    const { files, remote } = review(config, scope);
    if (state.pushedCommit) return status(config);
    if (!state.commit) {
      if (files.length) {
        git('add', '-A', '--', ...scope);
        const staged = git('write-tree');
        if (staged !== state.approvedTree) throw new Error('githubFilesChanged');
        state.reviewedTree = staged;
        review(config, scope);
        save();
        const user = api('user');
        if (!/^[A-Za-z0-9-]+$/u.test(user.login) || !Number.isSafeInteger(user.id)) throw new Error('githubPermissions');
        git('-c', `user.name=${user.login}`, '-c', `user.email=${user.id}+${user.login}@users.noreply.github.com`,
          'commit', '--only', '-m', setupCommitMessage(config), '--', ...scope);
      }
      state.commit = git('rev-parse', 'HEAD'); save();
    }
    review(config, scope);
    api(`repos/${config.repository}/actions/workflows/${workflowFile}/enable`, 'PUT');
    if (remote !== state.commit) {
      state.pushExpected = true; save();
      git('push', `https://github.com/${config.repository}.git`, `${state.commit}:refs/heads/${config.branch}`);
    }
    if (remoteHead(config) !== state.commit) throw new Error('githubRemoteChanged');
    state.pushedCommit = state.commit; save();
    return status(config, !state.pushExpected);
  }
  function dispatch(config, head) {
    if (remoteHead(config) !== head) throw new Error('githubRemoteChanged');
    // Persist the request before POST. If the response is lost, reconcile
    // this exact request on later reads instead of submitting a second run.
    clearRerun();
    delete state.runId;
    state.commit = head;
    state.pushedCommit = head;
    state.artifactVersion = 1;
    state.dispatchId = randomUUID();
    state.dispatchRequested = true;
    state.dispatchAt = now();
    state.dispatchSignature = state.secretSignature;
    save();
    try {
      api('repos/' + config.repository + '/actions/workflows/' + workflowFile + '/dispatches', 'POST',
        { ref: config.branch, inputs: { environment: config.environment, request_id: state.dispatchId } });
    } catch (error) {
      if (error.requestRejected) {
        state.dispatchRequested = false;
        state.dispatchAt = 0;
        save();
      }
      throw error;
    }
  }
  function status(config, submit = false) {
    config = validateDeployment(config);
    if (state.identity !== JSON.stringify(config)) throw new Error('githubTargetChanged');
    if (!state.commit) throw new Error('githubCommitMissing');
    const base = 'repos/' + config.repository + '/actions';
    const actions = 'https://github.com/' + config.repository + '/actions';
    const details = (run) => {
      if (!run || run.head_sha !== state.commit || run.head_branch !== config.branch || !Number.isSafeInteger(run.id)) return;
      if (state.dispatchId) {
        if (run.event !== 'workflow_dispatch' || run.display_title !== 'Cadrora / ' + config.environment + ' / ' + state.dispatchId) return;
      } else if (run.event !== 'push' && !(state.dispatchRequested && run.event === 'workflow_dispatch')) return;
      const jobs = api(base + '/runs/' + run.id + '/jobs?per_page=100').jobs;
      const publications = jobs.filter((job) => /(?:^|\/ )Publication \/ /u.test(job.name));
      const selected = publications.find((job) => job.name.endsWith('Publication / ' + config.environment));
      if (!selected && (publications.length || (run.event === 'workflow_dispatch' && !state.dispatchId))) return;
      if (!selected && run.status === 'completed' && run.conclusion === 'success') return;
      return { run, selected, shared: publications.length > 1 };
    };
    if (submit && !state.runId && !state.dispatchRequested) dispatch(config, state.commit);
    let match;
    if (state.runId) {
      if (!Number.isSafeInteger(state.runId)) throw new Error('githubRunInvalid');
      const result = api(base + '/runs/' + state.runId, 'GET', undefined, true);
      if (!result) return { status: 'completed', conclusion: 'expired', commit: state.commit, url: actions };
      if (result.id === state.runId) match = details(result);
      if (!match) { delete state.runId; clearRerun(); save(); }
    }
    if (!match) {
      const query = new URLSearchParams({ head_sha: state.commit, branch: config.branch, per_page: '100' });
      const runs = api(base + '/workflows/' + workflowFile + '/runs?' + query).workflow_runs;
      for (const run of runs) {
        match = details(run);
        if (match) break;
      }
      if (match) {
        state.runId = match.run.id;
        if (state.dispatchId && state.dispatchSignature === state.secretSignature) state.refreshRequired = false;
        save();
      }
    }
    if (!match) {
      const expired = state.dispatchId && (!state.dispatchRequested || now() - state.dispatchAt > 120_000);
      return { status: expired ? 'completed' : 'queued', conclusion: expired ? 'rerun-unconfirmed' : '',
        commit: state.commit, url: actions };
    }
    const { run: result, selected, shared } = match;
    if (state.expectedRunAttempt && result.run_attempt < state.expectedRunAttempt) {
      const waiting = now() - (state.rerunRequestedAt ?? 0) < 120_000 || result.status !== 'completed';
      return { status: waiting ? 'queued' : 'completed', conclusion: waiting ? '' : 'rerun-unconfirmed',
        runAttempt: result.run_attempt, commit: state.commit, runId: state.runId,
        url: actions + '/runs/' + state.runId };
    }
    if (state.expectedRunAttempt && result.run_attempt >= state.expectedRunAttempt) {
      if (state.rerunSignature === state.secretSignature) state.refreshRequired = false;
      clearRerun(); save();
    }
    // A push can publish several studios. A sibling failure must never
    // trigger a retry of the wrong site or hide this studio's success.
    const conclusion = shared && result.status === 'completed' && selected?.conclusion ? selected.conclusion : result.conclusion;
    if (result.status === 'completed' && conclusion === 'success'
      && (selected?.conclusion !== 'success' || !selected.steps?.some((step) => step.name === 'Publish the selected site' && step.conclusion === 'success'))) {
      throw new Error('githubRunInvalid');
    }
    const job = Number.isSafeInteger(selected?.id) ? '/job/' + selected.id : '';
    return { status: result.status, conclusion: conclusion ?? '', runId: state.runId, commit: state.commit, shared,
      runAttempt: result.run_attempt, createdAt: result.created_at, verifiedArtifact: state.artifactVersion === 1,
      url: actions + '/runs/' + state.runId + job };
  }
  function clearRerun() {
    for (const key of ['expectedRunAttempt', 'rerunRequestedAt', 'rerunSignature', 'rerunKind']) delete state[key];
  }
  function requestRerun(config, current, kind) {
    state.expectedRunAttempt = current.runAttempt + 1;
    state.rerunRequestedAt = now();
    state.rerunSignature = state.secretSignature;
    state.rerunKind = kind;
    save();
    try { api(`repos/${config.repository}/actions/runs/${state.runId}/${kind === 'all' ? 'rerun' : 'rerun-failed-jobs'}`, 'POST'); }
    catch (error) {
      // A definite refusal cannot produce a run. Network failures and 5xx may
      // have been accepted: keep their intent and reconcile before retrying.
      if (error.requestRejected) { clearRerun(); save(); }
      throw error;
    }
    return { ...current, status: 'queued', conclusion: '' };
  }
  function refresh(config) {
    config = validateDeployment(config);
    const current = status(config);
    if (current.status !== 'completed') return current;
    const plan = review(config, bind(config));
    configure(config);
    dispatch(config, plan.head);
    return status(config);
  }
  function retry(config) {
    config = validateDeployment(config);
    const current = status(config);
    if (current.status === 'completed' && current.conclusion === 'success') return current;
    if (current.status !== 'completed' && (state.runId || state.dispatchRequested)) return current;
    const plan = review(config, bind(config));
    if (!current.runId || current.shared || current.commit !== plan.head || state.refreshRequired
      || now() - Date.parse(current.createdAt) >= 30 * 86400_000) {
      dispatch(config, plan.head);
      return status(config);
    }
    if (current.status === 'completed') return requestRerun(config, current, 'failed');
    return current;
  }
  return { inspect, prepare, configure, publish, status, retry, settings, refresh };
}

if (import.meta.main) {
  const [action, requestPath, resultPath] = process.argv.slice(2);
  try {
    const request = JSON.parse(readFileSync(requestPath, 'utf8'));
    const root = process.cwd();
    let value;
    if (action === 'profiles') value = { profiles: availableProfiles(root) };
    else if (action === 'profile') value = createStudioProfile(root, request);
    else {
      const service = createGitHubSetup({ root, directory: dirname(requestPath) });
      if (action === 'inspect') value = service.inspect();
      else if (['prepare', 'configure', 'publish', 'status', 'retry', 'settings', 'refresh'].includes(action)) value = service[action](request);
      else throw new Error('githubConfigInvalid');
    }
    writePublicJson(resultPath, { ok: true, value });
  } catch (error) {
    const key = /^(?:github|profile)[A-Za-z]+$/u.test(error.message ?? '') ? error.message
      : error.message?.includes('site profile') ? 'profileMetadataInvalid' : 'githubCommandFailed';
    writePublicJson(resultPath, { ok: false, error: key, ...(error.logPath ? { logPath: error.logPath } : {}) });
    process.exitCode = 1;
  }
}
