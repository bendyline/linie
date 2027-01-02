// Publish Linie's documentation as pages of its website: a checkout of linie-site beside this one,
// which GitHub Pages serves as it is.
//
// The pages go into the site's `docs` folder. This script owns that folder and replaces it as a
// whole, so that the page of a deleted article does not stay behind. Everything else in the site
// is designed by hand and kept there: the home page, the stylesheet, and `templates/doc.html`, the
// frame that every page goes into. Nothing outside `docs` is written.
//
// Squisq turns the Markdown into HTML, as it does for reports in the app. Links between documents
// lead to their pages, and links to code lead to GitHub. Every link that stays on the site is
// checked before anything is written.
//
// Nothing is committed. Look at the result in the site's checkout, then commit and push there.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, posix, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const USAGE = `Usage: pnpm site:docs [options]

  --site <dir>  the checkout of linie-site (default: ../linie-site)
  --check       render the pages and check their links, but write nothing
  --force       replace a docs folder that this script did not write`;

const REPO = 'https://github.com/bendyline/linie';
const TEMPLATE = 'templates/doc.html';
/** Marks the docs folder as one this script may replace. */
const MARKER = '.generated.json';

/** The design documents, in the order a newcomer would read them. Others go under More. */
const DESIGN = [
  ['Overview', ['roadmap', 'security-model', 'architecture']],
  [
    'How Linie checks',
    [
      'scan-pipeline',
      'ai-pipeline',
      'finding-flaws',
      'probes',
      'npm',
      'releases',
      'websites',
      'security-reference',
    ],
  ],
  [
    'How Linie is built',
    ['content-store', 'style-guide', 'liniebench', 'gezel-workstream', 'publishing'],
  ],
];

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
for (const [at, arg] of args.entries()) {
  const known =
    ['--check', '--force', '--help', '--site'].includes(arg) || args[at - 1] === '--site';
  if (!known) fail(`Unknown option: ${arg}\n\n${USAGE}`);
}
if (args.includes('--help')) {
  console.log(USAGE);
  process.exit(0);
}

const site = resolve(root, option('--site') ?? join('..', 'linie-site'));
const isInside = (folder, path) => path === folder || path.startsWith(folder + sep);
if (isInside(root, site) || isInside(site, root)) {
  fail(`The site must be a checkout of its own, beside this one, not ${site}`);
}
if (!existsSync(join(site, TEMPLATE))) {
  fail(`No ${TEMPLATE} in ${site}. Is that a checkout of linie-site?`);
}

// Squisq comes with the engine, at the version that the app's reports use.
const engine = createRequire(join(root, 'packages', 'engine', 'package.json'));
const load = (name) => import(pathToFileURL(engine.resolve(name)).href);
const { parseMarkdown } = await load('@bendyline/squisq/markdown');
const { applyHtmlPageTemplate, collectLinkRefs, markdownDocToPlainHtmlParts } = await load(
  '@bendyline/squisq-formats/html',
);

const problems = [];

/** Every page, by the path of its Markdown in the repository. */
const pages = new Map();

function addPage(page) {
  const markdown = readFileSync(join(root, page.source), 'utf8');
  const doc = parseMarkdown(markdown);
  const front = doc.frontmatter ?? {};
  const { bodyHtml } = markdownDocToPlainHtmlParts(doc, {});
  const h1 = bodyHtml.match(/<h1>([\s\S]*?)<\/h1>/);
  const title = String(front.title ?? (h1 ? plain(h1[1]) : page.source));
  // The first paragraph that says what the page is about, past a decision's status.
  const paragraph = [...bodyHtml.matchAll(/<p>([\s\S]*?)<\/p>/g)]
    .map(([, inner]) => plain(inner))
    .find((text) => !text.startsWith('Status:'));
  const summary = String(front.summary ?? (paragraph ? firstSentence(paragraph) : ''));
  pages.set(page.source, { ...page, doc, title, summary, order: Number(front.order ?? 0) });
}

// Design documents.
const designNames = readdirSync(join(root, 'docs'))
  .filter((name) => name.endsWith('.md'))
  .map((name) => name.slice(0, -3));
const listed = new Set(DESIGN.flatMap(([, names]) => names));
const more = designNames.filter((name) => !listed.has(name)).sort();
const designGroups = [...DESIGN, ...(more.length ? [['More', more]] : [])];
for (const [group, names] of designGroups) {
  for (const name of names) {
    if (!designNames.includes(name)) {
      problems.push(`docs/${name}.md is listed in DESIGN, but there is no such file`);
      continue;
    }
    addPage({
      source: `docs/${name}.md`,
      out: `docs/design/${name}/index.html`,
      section: 'design',
      group,
    });
  }
}

// Decision records, with their list as the first page.
for (const name of readdirSync(join(root, 'docs', 'decisions')).sort()) {
  if (!name.endsWith('.md')) continue;
  const index = name === 'README.md';
  addPage({
    source: `docs/decisions/${name}`,
    out: index ? 'docs/decisions/index.html' : `docs/decisions/${name.slice(0, -3)}/index.html`,
    section: 'decisions',
    index,
  });
}

// The guide: the help articles from the app, by topic.
const helpRoot = 'packages/desktop/help/content';
const topics = readdirSync(join(root, helpRoot), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => {
    const yaml = readFileSync(join(root, helpRoot, name, '_topic.yaml'), 'utf8');
    const field = (key) => yaml.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))?.[1].trim();
    return { folder: name, name: field('name') ?? name, order: Number(field('order') ?? 0) };
  })
  .sort((a, b) => a.order - b.order);
for (const topic of topics) {
  for (const name of readdirSync(join(root, helpRoot, topic.folder))) {
    if (!name.endsWith('.md')) continue;
    addPage({
      source: `${helpRoot}/${topic.folder}/${name}`,
      out: `docs/guide/${topic.folder}/${name.slice(0, -3)}/index.html`,
      section: 'guide',
      topic: topic.folder,
    });
  }
}

const inSection = (section) => [...pages.values()].filter((page) => page.section === section);
const guideTopics = topics.map((topic) => ({
  ...topic,
  pages: inSection('guide')
    .filter((page) => page.topic === topic.folder)
    .sort((a, b) => a.order - b.order),
}));
const decisions = inSection('decisions').filter((page) => !page.index);

const SECTIONS = {
  guide: { title: 'Guide', out: 'docs/guide/index.html' },
  design: { title: 'Design', out: 'docs/design/index.html' },
  decisions: { title: 'Decisions', out: 'docs/decisions/index.html' },
};

/** The pages of a section, as the side bar lists them: groups of links. */
function sectionGroups(section) {
  if (section === 'guide') {
    return guideTopics.map(({ name, pages: list }) => ({ name, pages: list }));
  }
  if (section === 'design') {
    return designGroups.map(([name]) => ({
      name,
      pages: inSection('design').filter((page) => page.group === name),
    }));
  }
  return [{ name: null, pages: decisions }];
}

// Render every page, and the pages that list them.
const template = readFileSync(join(site, TEMPLATE), 'utf8');
/** Squisq's styles for its feature sections, written only once a page has one. */
let featureCss = null;
const files = new Map();

for (const page of pages.values()) {
  const links = new Map();
  for (const ref of collectLinkRefs(page.doc)) links.set(ref, resolveLink(page, ref));
  const parts = markdownDocToPlainHtmlParts(page.doc, {
    title: page.title,
    links,
    externalResources: 'deny',
  });
  let body = parts.bodyHtml;
  const head = [];
  if (body.includes('squisq-feature')) {
    featureCss = parts.featureHeadHtml.replace(/<\/?style[^>]*>/g, '').trim();
    head.push(`<link rel="stylesheet" href="${url(page.out, 'docs/squisq.css')}">`);
  }
  if (page.section === 'guide') {
    const topic = topics.find(({ folder }) => folder === page.topic);
    body = `<p class="doc-kicker">${escapeHtml(topic?.name ?? '')}</p>
<h1>${escapeHtml(page.title)}</h1>
<p class="doc-lead">${escapeHtml(page.summary)}</p>
${body}`;
  }
  const { html, headings } = withIds(body);
  const source = `<p class="doc-source">From <a href="${REPO}/blob/main/${page.source}"><code>${escapeHtml(page.source)}</code></a> in the Linie repository. <a href="${REPO}/issues">Suggest a change</a></p>`;
  files.set(
    page.out,
    framePage(page.out, {
      title: page.title,
      description: page.summary,
      section: page.section,
      head,
      main: `${html}\n${source}`,
      headings,
    }),
  );
}

files.set(
  SECTIONS.guide.out,
  framePage(SECTIONS.guide.out, {
    title: 'Guide',
    description: 'How to use Linie, and how far to trust its answers.',
    section: 'guide',
    main: `<h1 id="guide">Guide</h1>
<p class="doc-lead">How to use Linie, and how far to trust its answers. The app has the same articles under Help. There is
no release yet, so they describe the app as it is in the repository today.</p>
${guideTopics
  .map(
    ({ name, pages: list }) => `<h2 id="${slug(name)}">${escapeHtml(name)}</h2>
${cards(SECTIONS.guide.out, list)}`,
  )
  .join('\n')}`,
  }),
);

files.set(
  SECTIONS.design.out,
  framePage(SECTIONS.design.out, {
    title: 'Design',
    description: 'How Linie works inside, and why: the design documents from its repository.',
    section: 'design',
    main: `<h1 id="design">Design</h1>
<p class="doc-lead">How Linie works inside, and why. These are the design documents that its developers work from, so they
change as Linie does.</p>
${sectionGroups('design')
  .map(
    ({ name, pages: list }) => `<h2 id="${slug(name)}">${escapeHtml(name)}</h2>
${cards(SECTIONS.design.out, list)}`,
  )
  .join('\n')}`,
  }),
);

files.set(
  'docs/index.html',
  framePage('docs/index.html', {
    title: 'Documentation',
    description: 'How to use Linie, how it works inside, and the decisions behind it.',
    section: null,
    main: `<h1 id="documentation">Documentation</h1>
<p class="doc-lead">Everything here comes from the <a href="${REPO}">Linie repository</a>, and is published again when it
changes.</p>
<div class="doc-sections">
${[
  ['guide', 'How to use Linie, and how far to trust its answers.'],
  ['design', 'How Linie works inside: the security model, the pipelines, the roadmap.'],
  ['decisions', 'Choices that would be costly to reverse, with the alternatives that lost.'],
]
  .map(
    ([
      section,
      text,
    ]) => `<a class="doc-section" href="${url('docs/index.html', SECTIONS[section].out)}">
<strong>${SECTIONS[section].title}</strong>
<span>${text}</span>
<span class="doc-count">${countOf(section)}</span>
</a>`,
  )
  .join('\n')}
</div>`,
  }),
);

if (featureCss !== null) files.set('docs/squisq.css', `${featureCss}\n`);

checkLinks();
if (problems.length > 0) {
  fail(`The pages were not written:\n${problems.map((problem) => `- ${problem}`).join('\n')}`);
}

const shown = relative(process.cwd(), site) || '.';
if (args.includes('--check')) {
  console.log(`${files.size} pages rendered, every link checked. Nothing was written.`);
  process.exit(0);
}

const out = join(site, 'docs');
if (existsSync(out)) {
  const entries = readdirSync(out);
  if (entries.length > 0 && !entries.includes(MARKER) && !args.includes('--force')) {
    fail(`${out} was not written by this script, so it was left alone. Use --force to replace it.`);
  }
  await rm(out, { recursive: true, force: true });
}
for (const [path, text] of files) {
  await mkdir(join(site, posix.dirname(path)), { recursive: true });
  await writeFile(join(site, path), text);
}
await writeFile(
  join(out, MARKER),
  `${JSON.stringify(
    {
      generator: 'scripts/site-docs.mjs in bendyline/linie',
      note: 'Generated. Change the Markdown in the Linie repository and run pnpm site:docs there.',
    },
    null,
    2,
  )}\n`,
);
console.log(`${files.size} pages written to ${join(shown, 'docs')}. Nothing was committed.`);

// --- Pages ---

/** One page: the site's frame around a side bar, the article, and what is on the page. */
function framePage(path, { title, description, section, head = [], main, headings = [] }) {
  const nav = sideBar(path, section);
  const toc = headings.filter(({ level }) => level === 2);
  const aside =
    toc.length >= 2
      ? `<aside class="doc-toc" aria-label="On this page">
<p>On this page</p>
<ul>${toc.map(({ id, text }) => `<li><a href="#${id}">${escapeHtml(text)}</a></li>`).join('')}</ul>
</aside>`
      : '';
  const frame = section
    ? template.replace(`data-nav="${section}"`, `data-nav="${section}" aria-current="page"`)
    : template;
  return applyHtmlPageTemplate(
    frame,
    {
      title: `${title} · Linie`,
      bodyHtml: `<div class="doc">
${nav}
<article class="doc-article prose">
${main}
</article>
${aside}
</div>`,
      headHtml: head.join('\n'),
      values: { description },
    },
    { templatePath: TEMPLATE, outputPath: path },
  );
}

function sideBar(path, section) {
  const link = (to, text) =>
    `<a href="${url(path, to)}"${to === path ? ' aria-current="page"' : ''}>${text}</a>`;
  if (!section) {
    return `<nav class="doc-nav" aria-label="Documentation">
<ul>${Object.values(SECTIONS)
      .map(({ out, title }) => `<li>${link(out, title)}</li>`)
      .join('')}</ul>
</nav>`;
  }
  const { title, out } = SECTIONS[section];
  const groups = sectionGroups(section)
    .map(
      ({ name, pages: list }) => `${name ? `<h2>${escapeHtml(name)}</h2>` : ''}
<ul>${list.map((page) => `<li>${link(page.out, navTitle(page))}</li>`).join('')}</ul>`,
    )
    .join('\n');
  return `<nav class="doc-nav" aria-label="${title}">
<p class="doc-nav-title">${link(out, title)}</p>
${groups}
</nav>`;
}

/** A decision's number stands apart, so that the titles line up. */
function navTitle(page) {
  const numbered = page.section === 'decisions' && page.title.match(/^(\d{4})\s*[—-]\s*(.*)$/);
  return numbered
    ? `<span class="doc-number">${numbered[1]}</span> ${escapeHtml(numbered[2])}`
    : escapeHtml(page.title);
}

function cards(path, list) {
  return `<ul class="doc-cards">${list
    .map(
      (page) =>
        `<li><a href="${url(path, page.out)}"><strong>${navTitle(page)}</strong><span>${escapeHtml(page.summary)}</span></a></li>`,
    )
    .join('')}</ul>`;
}

function countOf(section) {
  const count = section === 'decisions' ? decisions.length : inSection(section).length;
  const noun = { guide: 'articles', design: 'documents', decisions: 'records' }[section];
  return `${count} ${noun}`;
}

// --- Links ---

/** Where a link in a document leads on the site: its page, or the file on GitHub. */
function resolveLink(page, ref) {
  if (/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(ref)) return ref;
  const hash = ref.indexOf('#');
  const path = hash === -1 ? ref : ref.slice(0, hash);
  const fragment = hash === -1 ? '' : ref.slice(hash);
  const target = posix.normalize(posix.join(posix.dirname(page.source), decodeURI(path)));
  if (target.startsWith('..')) {
    problems.push(`${page.source}: ${ref} leads out of the repository`);
    return ref;
  }
  const linked = pages.get(target);
  if (linked) return url(page.out, linked.out) + fragment;
  if (!existsSync(join(root, target))) {
    problems.push(`${page.source}: ${ref} leads nowhere`);
    return ref;
  }
  const kind = statSync(join(root, target)).isDirectory() ? 'tree' : 'blob';
  return `${REPO}/${kind}/main/${target}${fragment}`;
}

/** A link from one page of the site to another, as short as it gets. */
function url(from, to) {
  const folder = to.endsWith('/index.html') || to === 'index.html';
  const target = folder ? posix.dirname(to) : to;
  const way = posix.relative(posix.dirname(from), target);
  if (!folder) return way;
  return way === '' ? './' : `${way}/`;
}

/** Every link on the pages that stays on the site must lead to a page, and to a place on it. */
function checkLinks() {
  for (const [path, html] of files) {
    for (const [, raw] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const link = decodeEntities(raw);
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(link)) continue;
      const hash = link.indexOf('#');
      const part = hash === -1 ? link : link.slice(0, hash);
      const fragment = hash === -1 ? '' : decodeURIComponent(link.slice(hash + 1));
      let target = part === '' ? path : posix.normalize(posix.join(posix.dirname(path), part));
      if (part.endsWith('/') || part === '.' || part === '..')
        target = posix.join(target, 'index.html');
      if (target.startsWith('..')) {
        problems.push(`${path}: ${link} leads out of the site`);
        continue;
      }
      const found = files.get(target) ?? readSitePage(target);
      if (found === null) {
        problems.push(`${path}: ${link} leads nowhere`);
      } else if (fragment && !found.includes(`id="${fragment}"`)) {
        problems.push(`${path}: ${link} leads to a page without #${fragment}`);
      }
    }
  }
}

/** A file of the site outside docs, which is replaced. Null when there is none. */
function readSitePage(path) {
  if (path === 'docs' || path.startsWith('docs/')) return null;
  const file = join(site, path);
  if (!existsSync(file) || statSync(file).isDirectory()) return null;
  return path.endsWith('.html') ? readFileSync(file, 'utf8') : '';
}

// --- Text ---

/** Headings get the ids that GitHub gives them, so that links written for GitHub still work. */
function withIds(html) {
  const seen = new Map();
  const headings = [];
  const result = html.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (_, level, inner) => {
    const base = slug(plain(inner));
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const id = count === 0 ? base : `${base}-${count}`;
    headings.push({ level: Number(level), id, text: plain(inner) });
    return `<h${level} id="${id}">${inner}</h${level}>`;
  });
  return { html: result, headings };
}

function slug(text) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-');
}

function plain(html) {
  return decodeEntities(html.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeEntities(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function firstSentence(text) {
  const end = text.search(/[.:](\s|$)/);
  return end === -1 ? text : text.slice(0, end + 1);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
