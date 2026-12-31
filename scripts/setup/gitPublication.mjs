import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { staticProfileImages } from '../sites/profileAssets.mjs';
import { loadSiteProfile } from '../sites/loadProfile.mjs';
import { literalSitePhotos } from './literalSitePhotos.mjs';
import { profileFiles } from './siteProfile.mjs';

const profileEntries = ['profile.json', 'site.ts', 'theme.css'];

export function publicationScope(root, config) {
  const scope = ['.cadrora/deployments/' + config.instance + '.json', 'sites/' + config.profile];
  for (const path of ['.cadrora', '.cadrora/deployments', scope[0], 'sites', scope[1]]) {
    const absolute = join(root, path);
    if (existsSync(absolute) && lstatSync(absolute).isSymbolicLink()) throw new Error('githubUnsafeFiles');
  }
  const files = profileFiles(root, config.profile);
  if (files.some((file) => /(?:^|\/)\.|\.(?:env|pem|key|p12|pfx)$/iu.test(file))) throw new Error('githubUnsafeFiles');
  for (const file of profileEntries) {
    if (!files.includes(scope[1] + '/' + file)) throw new Error('githubIncompleteProfile');
  }
  return scope;
}

// Use NUL separators and disable rename detection. A move into or out of the
// profile must expose both paths, including the deletion of the source.
export function gitReview(root, git, scope) {
  const fields = git('diff', '--name-status', '--no-renames', '-z', 'HEAD', '--').split('\0');
  if (fields.at(-1) === '') fields.pop();
  if (fields.length % 2) throw new Error('githubGitFailed');
  const changes = [];
  for (let i = 0; i < fields.length; i += 2) changes.push([fields[i], fields[i + 1]]);
  // A staged edit can be hidden by restoring the working copy to HEAD.
  // git write-tree still includes it, whereas commit --only would exclude it.
  // Reject that discrepancy before configuring the GitHub environment.
  const staged = git('diff', '--cached', '--name-status', '--no-renames', '-z', 'HEAD', '--').split('\0');
  if (staged.at(-1) === '') staged.pop();
  const reviewed = new Map(changes.map(([action, path]) => [path, action]));
  for (let i = 0; i < staged.length; i += 2) {
    const path = staged[i + 1];
    if (!path) throw new Error('githubGitFailed');
    if (path !== scope[0] && !path.startsWith(scope[1] + '/')) throw new Error('githubUnrelatedChanges');
    if (reviewed.get(path) !== staged[i]) throw new Error('githubFilesChanged');
  }
  for (const path of git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean)) changes.push(['A', path]);
  changes.sort((a, b) => a[1].localeCompare(b[1]));
  const files = [];
  const hash = createHash('sha256');
  for (const [action, path] of changes) {
    if (path !== scope[0] && !path.startsWith(scope[1] + '/')) throw new Error('githubUnrelatedChanges');
    if (!['A', 'M', 'D'].includes(action) || path.split('/').includes('..')
      || [...path].some((letter) => letter.codePointAt(0) < 32)) throw new Error('githubUnsafeFiles');
    const absolute = join(root, path);
    let signature;
    if (action !== 'D') {
      const stat = lstatSync(absolute);
      if (!stat.isFile()) throw new Error('githubUnsafeFiles');
      signature = [stat.mode, createHash('sha256').update(readFileSync(absolute)).digest('hex')];
    }
    files.push(action + '  ' + path);
    hash.update(JSON.stringify([action, path, signature]));
  }
  return { files, signature: hash.digest('hex') };
}

// Build exactly the scoped tree Git would commit, including its ignore rules
// and clean filters. The real index (including any staged edits) stays intact.
export function publicationTree(root, directory, git, withIndex, scope, config, changed) {
  const profile = loadSiteProfile(config.profile, root);
  const required = [scope[0], ...profileEntries.map((file) => scope[1] + '/' + file),
    ...(profile.document.fonts ?? []).map((url) => url.slice(1))];
  required.push(...staticProfileImages(profile).map((url) => 'public' + url));
  if (profile.deployment?.initialSettingsSql) required.push(profile.deployment.initialSettingsSql);

  let tree;
  if (changed) {
    const temporary = mkdtempSync(resolve(directory, 'review-'));
    try {
      const index = withIndex(join(temporary, 'index'));
      index('read-tree', 'HEAD');
      index('add', '-A', '--', ...scope);
      tree = index('write-tree');
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  } else {
    tree = git('rev-parse', 'HEAD^{tree}');
  }
  const entries = git('ls-tree', '-r', '-z', tree, '--', ...required, 'public/brand', 'public/demo/face-search').split('\0');
  const regular = new Set(entries.filter((line) => /^100(?:644|755) blob [a-f0-9]+\t/u.test(line))
    .map((line) => line.slice(line.indexOf('\t') + 1)));
  if (required.some((path) => !regular.has(path))) throw new Error('githubIncompleteProfile');
  // Check the proposed blob, including any Git clean filters, without importing it.
  const module = git('cat-file', 'blob', tree + ':' + scope[1] + '/site.ts');
  if (literalSitePhotos(module).some(url => !regular.has('public' + url))) throw new Error('githubIncompleteProfile');
  return tree;
}
