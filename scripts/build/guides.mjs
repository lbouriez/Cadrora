import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Marked, Renderer } from 'marked';
import paths from '../../src/shared/guidePaths.json' with { type: 'json' };
import labels from '../../src/shared/i18n/guideNavigation.json' with { type: 'json' };
import { selectedSite } from './siteDefinition.mjs';

// Every served document has a fixed source in the checkout, never a request-derived file.
const guides = [
  ['docs/demarrer-fr.md', paths.setup.fr, 'fr'],
  ['docs/deployment.md', paths.setup.en, 'en'],
  ['docs/livraison-privee.md', paths.delivery.fr, 'fr'],
  ['docs/after-deployment.md', paths.delivery.en, 'en'],
  ['docs/lightroom-fr.md', paths.lightroom.fr, 'fr'],
  ['docs/lightroom.md', paths.lightroom.en, 'en'],
  ['docs/deployment-advanced.md', paths.advanced, 'en'],
  ['docs/free-tier.md', paths.hosting, 'fr'],
  ['LICENSE.md', paths.license, 'en'],
];
const cssUrl = '/guides/reading.css';
const links = new Map(guides.map(([source, path]) => [source, path]));
const repository = 'https://github.com/lbouriez/Cadrora/blob/main/';
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function guideLink(file, href) {
  const uri = new URL(href, repository + file);
  if (uri.protocol !== 'https:' || uri.username || uri.password) throw new Error('Unsupported guide link in ' + file);
  if (!uri.href.startsWith(repository)) return uri.href;
  const local = links.get(uri.pathname.slice(new URL(repository).pathname.length));
  return local ? local + uri.search + uri.hash : uri.href;
}

// No raw HTML, scripts, embedded media or external styles in the reading view.
// Keep explicit source anchors and GitHub-style fragment links across the guides.
export function guideArticle(file, markdown) {
  const ids = new Set();
  let heading;
  const renderer = {
    heading({ depth, text, tokens }) {
      const stem = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s/gu, '-');
      let id = stem;
      for (let suffix = 1; ids.has(id); suffix++) id = stem + '-' + suffix;
      ids.add(id);
      heading = escape(id);
      return `<h${depth} id="${escape(id)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
    table(token) {
      if (!heading) throw new Error('Guide table needs a preceding heading in ' + file);
      return `<div class="comparison" tabindex="0" role="region" aria-labelledby="${heading}">${Renderer.prototype.table.call(this, token)}</div>\n`;
    },
    link({ href, tokens }) {
      // Keep plain HTTP examples (including the licence's sample notice) as text.
      if (href.startsWith('http://')) return this.parser.parseInline(tokens);
      return `<a href="${escape(guideLink(file, href))}">${this.parser.parseInline(tokens)}</a>`;
    },
    html({ text }) {
      if (/^<a id="[a-z][a-z0-9-]*">$/u.test(text) || text === '</a>') return text;
      throw new Error('Unexpected HTML in ' + file);
    },
    image() { throw new Error('Unexpected embedded image in ' + file); },
  };
  return new Marked({ renderer }).parse(markdown, { async: false });
}

export function includesGuides(site) {
  return site.home.sections.some(section => ['stack', 'faq', 'hosting'].includes(section));
}

async function documentFor([file, path, language]) {
  const markdown = await readFile(file, 'utf8');
  const title = markdown.match(/^# (.+)$/mu)?.[1];
  if (!title) throw new Error('Missing title in ' + file);
  const copy = labels[language];
  const link = (href, label) => `<a href="${href}"${href === path ? ' aria-current="page"' : ''}>${escape(label)}</a>`;
  let body = guideArticle(file, markdown);
  if (path === paths.hosting) {
    const boundary = '<p><a id="budget-en"></a></p>';
    if (!body.includes(boundary)) throw new Error('Missing English hosting section');
    body = body.replace(boundary, '<section lang="en" id="budget-en">') + '</section>';
  }
  const navigation = lang => {
    const destinations = ['setup', 'delivery', 'lightroom'].map(key => link(paths[key][lang], labels[lang][key]));
    return `<nav lang="${lang}" aria-label="${escape(labels[lang].title)}">${destinations.join('')}</nav>`;
  };
  return `<!doctype html>
<html lang="${language}" data-site="cadrora"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>${escape(title)} · Cadrora</title>
<link rel="stylesheet" href="${cssUrl}"></head>
<body id="top"><a class="skip" href="#guide">${copy.skip}</a>
<header><a class="wordmark" href="/${language}/">Cadrora</a>
${navigation(language)}${path === paths.hosting ? navigation('en') : ''}</header>
<main id="guide"><article>${body}</article></main>
<footer>${link('/' + language + '/', copy.home)}${link('#top', copy.top)}</footer>
</body></html>\n`;
}

async function stylesheet() {
  const sources = ['src/app/styles/tokens.css', 'sites/cadrora/theme.css', 'scripts/build/guides.css'];
  return (await Promise.all(sources.map(file => readFile(file, 'utf8')))).join('\n');
}

export async function writeGuides(output, site) {
  if (!includesGuides(site)) return;
  for (const guide of guides) {
    const file = join(output, guide[1], 'index.html');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, await documentFor(guide));
  }
  await writeFile(join(output, cssUrl), await stylesheet());
}

// Vite's SPA fallback would otherwise render Home for a direct guide visit.
export function serveGuides() {
  let enabled;
  return async (request, response, next) => {
    try {
      const path = request.url?.split('?')[0];
      const guide = guides.find(([, href]) => href === path);
      if ((!guide && path !== cssUrl) || !['GET', 'HEAD'].includes(request.method)) return next();
      enabled ??= selectedSite().then(({ site }) => includesGuides(site));
      if (!(await enabled)) return next();
      const body = guide ? await documentFor(guide) : await stylesheet();
      response.setHeader('Content-Type', (guide ? 'text/html' : 'text/css') + '; charset=utf-8');
      response.setHeader('Cache-Control', 'no-store');
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch (error) {
      next(error);
    }
  };
}

if (import.meta.main) await writeGuides('dist/client', (await selectedSite()).site);
