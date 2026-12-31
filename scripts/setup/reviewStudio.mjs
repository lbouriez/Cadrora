import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { runnerImport } from 'vite';
import { copyLeaves, sharedCopy, validateProfileCopy } from '../build/profileCopy.mjs';
import { buildMetadata, loadSiteProfile } from '../sites/loadProfile.mjs';
import { isStudioTemplate, profileIdPattern, studioTemplate } from './siteProfile.mjs';
import wording from './studioReview.json' with { type: 'json' };

const label = key => [...new Set(wording[key])].join(' / ');
const files = ['profile.json', 'site.ts', 'theme.css', 'initial-settings.sql', 'README.md'];

function snapshot(root, id) {
  const directory = join(root, 'sites', id);
  if (!lstatSync(join(root, 'sites')).isDirectory() || !lstatSync(directory).isDirectory()) throw new Error(label('invalid'));
  return Object.fromEntries(files.map(file => {
    const path = join(directory, file);
    if (!lstatSync(path).isFile()) throw new Error(label('invalid'));
    return [file, readFileSync(path, 'utf8')];
  }));
}

function copyGroup(key) {
  if (/^gallery\.hero/u.test(key)) return 'hero';
  if (/^gallery\.(?:service|studioSession|price)/u.test(key)) return 'sessions';
  if (/^gallery\.(?:portfolio|selectedWork|viewStory|events|noEvents)/u.test(key)) return 'work';
  if (/^gallery\.(?:approach|about)/u.test(key)) return 'about';
  if (/^gallery\.(?:contact|footer)/u.test(key)) return 'contact';
  return 'other';
}

function compare(site, profile, template, model, resources) {
  const groups = new Map();
  const add = (group, name, current, proposed, fallback) => {
    if (JSON.stringify(current) === JSON.stringify(proposed)) return;
    const display = value => value === undefined
      ? fallback === undefined ? label('absent') : `[${label('inherited')}] ${JSON.stringify(fallback)}`
      : JSON.stringify(value);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(`${name}   ${display(current)} → ${display(proposed)}`);
  };
  const compareFields = (group, left, right) => {
    for (const name of new Set([...Object.keys(left), ...Object.keys(right)])) add(group, name, left[name], right[name]);
  };
  const homeOptions = home => Object.fromEntries(Object.entries(home).filter(([key]) => !['primaryAction', 'secondaryAction'].includes(key)));
  compareFields('layout', homeOptions(site.home), homeOptions(template.home));
  add('layout', 'navigation', site.navigation, template.navigation);
  const document = item => ({ ...item.document, shareImage: buildMetadata(item).shareImage });
  compareFields('documents', document(profile), document(model));
  for (const field of ['logoUrl', 'heroImageUrl', 'heroAccentImageUrl', 'privateGalleryCoverUrl', 'mapPreviewUrl', 'additionalImages']) {
    add('appearance', field, site[field], template[field]);
  }
  compareFields('appearance', site.serviceImages, template.serviceImages);
  for (const language of ['fr', 'en']) {
    add('documents', language + ' description', site.description[language], template.description[language]);
    const left = new Map(copyLeaves(site.copy[language]));
    const right = new Map(copyLeaves(template.copy[language]));
    const defaults = new Map(copyLeaves(resources[language]));
    function action(item, copy) {
      const labels = [...new Set([item.labelKey, item.shortLabelKey])].map(key => copy.get(key) ?? defaults.get(key) ?? key);
      return labels.join(' / ') + ' (' + item.href + ')';
    }
    for (const name of ['primaryAction', 'secondaryAction']) {
      add('layout', language.toUpperCase() + ' ' + label(name), action(site.home[name], left), action(template.home[name], right));
    }
    for (const key of new Set([...left.keys(), ...right.keys()])) {
      add(copyGroup(key), language.toUpperCase() + ' ' + key, left.get(key), right.get(key), defaults.get(key));
    }
  }
  return groups;
}

// Modify only literal properties of the generated object. Never rewrite a
// whole TS module, guess at a custom export, or regenerate an owner's files.
function layoutEdits(source, home) {
  const file = ts.createSourceFile('site.ts', source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.filter(ts.isVariableStatement)
    .flatMap(statement => [...statement.declarationList.declarations])
    .find(item => ts.isIdentifier(item.name) && item.name.text === 'studioSite');
  const exported = file.statements.some(statement => ts.isExportAssignment(statement)
    && ts.isIdentifier(statement.expression) && statement.expression.text === 'studioSite');
  let object = declaration?.initializer;
  while (object && (ts.isSatisfiesExpression(object) || ts.isAsExpression(object))) object = object.expression;
  const properties = value => {
    if (!value || !ts.isObjectLiteralExpression(value)) return null;
    const fields = new Map();
    for (const field of value.properties) {
      if (!ts.isPropertyAssignment(field) || !ts.isIdentifier(field.name) || fields.has(field.name.text)) return null;
      fields.set(field.name.text, field.initializer);
    }
    return fields;
  };
  const fields = properties(properties(object)?.get('home'));
  const sections = fields?.get('sections');
  const presentation = fields?.get('presentation');
  if (!exported || !sections || !ts.isArrayLiteralExpression(sections) || !sections.elements.every(ts.isStringLiteral)
    || !presentation || !ts.isStringLiteral(presentation) || presentation.text !== 'editorial'
    || (fields.has('layout') && (!ts.isStringLiteral(fields.get('layout')) || fields.get('layout').text !== 'studio'))
    || home.presentation !== presentation.text || home.layout !== fields.get('layout')?.text
    || JSON.stringify(sections.elements.map(item => item.text)) !== JSON.stringify(home.sections)) return {};
  const insertions = {};
  if (!fields.has('layout')) {
    const start = presentation.parent.getStart(file);
    const indent = source.slice(source.lastIndexOf('\n', start - 1) + 1, start);
    const line = source.includes('\r\n') ? '\r\n' : '\n';
    insertions.layout = [start, "layout: 'studio'," + (/^\s*$/u.test(indent) ? line + indent : ' ')];
  }
  if (!home.sections.includes('work')) insertions.work = [sections.getStart(file) + 1, "'work', "];
  return insertions;
}

export async function reviewStudio(root, id) {
  if (typeof id !== 'string' || !profileIdPattern.test(id) || ['studio', 'cadrora', 'atelier-giulia'].includes(id)) throw new Error(label('invalid'));
  const original = snapshot(root, id);
  const model = snapshot(root, 'studio');
  const profile = loadSiteProfile(id, root);
  if (!isStudioTemplate(profile.setupTemplate)) throw new Error(label('invalid'));
  const load = async name => (await runnerImport(join(root, 'sites', name, 'site.ts'))).module.default;
  const site = await load(id);
  const template = await load('studio');
  if (site.id !== id || site.heroImageUrl !== profile.heroImageUrl) throw new Error(label('invalid'));
  const resources = await sharedCopy(site, root);
  const changes = compare(site, profile, template, JSON.parse(model['profile.json']), resources);
  const edits = layoutEdits(original['site.ts'], site.home);
  const code = createHash('sha256').update(JSON.stringify([id, original, model, resources, studioTemplate])).digest('hex').slice(0, 16);
  const command = 'npm run profile:review -- ' + id;
  const lines = [label('title'), `${profile.name} (${id})   ${profile.setupTemplate} → ${studioTemplate}`,
    ...(profile.setupTemplate === 'studio-v1' ? [label('legacy')] : []), label('legend'),
    `home.layout = ${site.home.layout ?? label('classic')}   home.sections = ${site.home.sections.join(', ')}`];
  for (const [group, differences] of changes) lines.push('', label(group), ...differences.map(line => '  ' + line));
  lines.push('', label('files'));
  for (const name of files) {
    const current = original[name].replaceAll("data-site='" + id + "'", "data-site='studio'");
    lines.push('  ' + name + '   ' + label(current === model[name] ? 'unchanged' : 'different'));
  }
  lines.push('', label('effects'), label('catalog'), label('safe'), '', label('keep'), command + ' --keep');
  if (edits.layout) lines.push(label('layoutOnly'), command + ' --layout ' + code);
  if (edits.work) lines.push(label('withWork'), command + ' --with-work ' + code);
  if (!edits.layout && !edits.work && (site.home.layout !== 'studio' || !site.home.sections.includes('work'))) lines.push(label('manual'));
  return { report: lines.join('\n'), original, code, edits, resources, site };
}

export async function applyStudioChoice(root, id, choice, code) {
  const review = await reviewStudio(root, id);
  if (choice === '--keep') return label('keep');
  if (code !== review.code) throw new Error(label('reviewAgain'));
  const { edits, original, resources, site } = review;
  const work = choice === '--with-work';
  if (work ? !edits.work : choice !== '--layout' || !edits.layout) throw new Error(label('manual'));
  const sections = work ? ['work', ...site.home.sections] : site.home.sections;
  validateProfileCopy({ ...site, home: { ...site.home, layout: 'studio', sections } }, resources);
  let source = original['site.ts'];
  const insertions = [edits.layout, work && edits.work].filter(Boolean).sort(([left], [right]) => right - left);
  for (const [offset, text] of insertions) source = source.slice(0, offset) + text + source.slice(offset);
  const target = join(root, 'sites', id, 'site.ts');
  const temp = target + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, source, { flag: 'wx', mode: lstatSync(target).mode });
  try {
    if (JSON.stringify(snapshot(root, id)) !== JSON.stringify(original)) throw new Error(label('reviewAgain'));
    renameSync(temp, target);
  } finally { rmSync(temp, { force: true }); }
  return label('saved');
}

if (import.meta.main) {
  const [id, choice, code, ...extra] = process.argv.slice(2);
  try {
    if (!id || extra.length || (choice === '--keep' && code)) throw new Error(label('usage') + '   npm run profile:review -- <profile>');
    const root = process.cwd();
    const message = choice ? await applyStudioChoice(root, id, choice, code) : (await reviewStudio(root, id)).report;
    process.stdout.write(message + '\n');
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
