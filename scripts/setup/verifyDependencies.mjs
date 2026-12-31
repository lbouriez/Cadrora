import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const sameMap = (left = {}, right = {}) => object(left) && object(right)
  && Object.keys(left).length === Object.keys(right).length
  && Object.entries(left).every(([key, value]) => right[key] === value);
const supports = (list, value) => !list || (Array.isArray(list)
  && !list.includes(`!${value}`)
  && (list.includes('any') || list.includes(value) || list.every((item) => item.startsWith('!'))));

function runtimeLibc() {
  if (process.platform !== 'linux') return undefined;
  const report = process.report?.getReport();
  if (report?.header?.glibcVersionRuntime) return 'glibc';
  if (report?.sharedObjects?.some((file) => /ld-musl-|libc\.musl-/u.test(file))) return 'musl';
  return undefined;
}

// Follow actual lockfile locations so that a nested dependency cannot mask a
// same-named, top-level package still required by another parent.
function dependencyPath(packages, parent, name) {
  for (;;) {
    const key = (parent ? parent + '/' : '') + 'node_modules/' + name;
    if (Object.hasOwn(packages, key)) return key;
    if (!parent) return null;
    const boundary = parent.lastIndexOf('/node_modules/');
    parent = boundary < 0 ? '' : parent.slice(0, boundary);
  }
}

function optionalOmissions(packages, installed, platform, arch, libc) {
  const excluded = new Set();
  const parents = new Map();
  for (const [path, item] of Object.entries(packages)) {
    if (item.optional && !Object.hasOwn(installed, path) &&
      (!supports(item.os, platform) || !supports(item.cpu, arch) ||
        (platform === 'linux' && libc && !supports(item.libc, libc)))) excluded.add(path);
    const dependencies = { ...item.dependencies, ...item.optionalDependencies, ...item.peerDependencies,
      ...(!path ? item.devDependencies : undefined) };
    for (const name of Object.keys(dependencies)) {
      const child = dependencyPath(packages, path, name);
      if (!child || !packages[child].optional || Object.hasOwn(installed, child)) continue;
      if (!parents.has(child)) parents.set(child, new Set());
      parents.get(child).add(path);
    }
  }
  // npm omits transitive helpers that have no applicable parents. Unknown
  // platform, missing or shared ancestry, and cycles stay mandatory.
  let size;
  do {
    size = excluded.size;
    for (const [path, requiredBy] of parents) {
      if ([...requiredBy].every((parent) => excluded.has(parent))) excluded.add(path);
    }
  } while (size !== excluded.size);
  return excluded;
}

// Runs before dependency installation; use only Node built-ins. A usable tree
// must match the lock, not merely satisfy the package.json version ranges.
export function verifyInstalledDependencies(root, platform = process.platform, arch = process.arch, libc = runtimeLibc()) {
  try {
    const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
    const manifest = read(resolve(root, 'package.json'));
    const lock = read(resolve(root, 'package-lock.json'));
    const installed = read(resolve(root, 'node_modules/.package-lock.json'));
    if (lock.lockfileVersion !== 3 || installed.lockfileVersion !== 3
      || !object(lock.packages) || !object(installed.packages) || !object(lock.packages[''])) return false;
    for (const kind of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      if (!sameMap(manifest[kind], lock.packages[''][kind])) return false;
    }
    for (const path of Object.keys(installed.packages)) {
      if (path && !object(lock.packages[path])) return false;
    }
    const omitted = optionalOmissions(lock.packages, installed.packages, platform, arch, libc);
    const modules = resolve(root, 'node_modules') + sep;
    for (const [path, expected] of Object.entries(lock.packages)) {
      if (!path) continue;
      const directory = resolve(root, path);
      if (!path.startsWith('node_modules/') || !directory.startsWith(modules)
        || !object(expected) || expected.link || expected.inBundle) return false;
      const actual = installed.packages[path];
      if (omitted.has(path)) continue;
      if (!object(actual) || actual.link || ['version', 'integrity', 'resolved'].some((key) => actual[key] !== expected[key])) return false;
      if (read(resolve(directory, 'package.json')).version !== expected.version) return false;
    }
    return true;
  } catch {
    return false;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = process.argv[2] && verifyInstalledDependencies(process.argv[2]) ? 0 : 1;
}
