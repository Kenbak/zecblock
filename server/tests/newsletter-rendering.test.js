const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const root = path.resolve(__dirname, '../..');
const dir = path.join(root, 'content/newsletter');
const cache = new Map();

// Load the real page components, so the tests cover what a reader gets and not only the parser.
function load(file) {
  const found = [file, `${file}.ts`, `${file}.tsx`, `${file}/index.ts`].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
  assert.ok(found, `cannot resolve ${file}`);
  if (cache.has(found)) return cache.get(found).exports;
  const module = { exports: {} };
  cache.set(found, module);
  const { outputText } = ts.transpileModule(fs.readFileSync(found, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const resolve = (name) => {
    if (name.startsWith('@/')) return load(path.join(root, name.slice(2)));
    return name.startsWith('.') ? load(path.resolve(path.dirname(found), name)) : require(name);
  };
  new Function('module', 'exports', 'require', outputText)(module, module.exports, resolve);
  return module.exports;
}

const { NewsletterContent } = load(path.join(root, 'components/newsletter/NewsletterContent.tsx'));
const { parseNewsletterSource } = load(path.join(root, 'lib/newsletter/frontmatter.ts'));
const { extractSections } = load(path.join(root, 'lib/newsletter/index.ts'));

const render = (content) => renderToStaticMarkup(React.createElement(NewsletterContent, { content }));
const decode = (s) => s.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const BLOCK_TAG = /^(?:p|div|li|h\d|td|th|br|blockquote|tr)\b/;
// Splitting on tags leaves text at even positions and tag contents at odd ones.
const visible = (html) => decode(html.split(/<([^>]+)>/).map((part, i) => (i % 2 === 0 ? part : BLOCK_TAG.test(part) ? '\n' : '')).join(''));
const squash = (s) => s.replace(/[*`\\\s]+/g, '').toLowerCase();
const count = (text, needle) => text.split(needle).length - 1;

const issues = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((file) => {
  const { content } = parseNewsletterSource(fs.readFileSync(path.join(dir, file), 'utf8'));
  return { file, content, text: visible(render(content)) };
});

const isSeparator = (line = '') => /^\|[\s\-:|]+\|$/.test(line.trim());
// Titles the page replaces with its own label, and lead-in labels it drops on purpose.
const REPLACED = /^(#{1,2} |### (Grant (Pipeline|Tracker|Decisions)))/i;
const DROPPED_LABEL = /^(\*\*Editorial[^*]*:\*\*|→|Live data:|\*Support ZecBlock:\*.*)\s*/;

/** Every piece of text a reader should find. Lists and quotes are restyled, so prose is compared phrase by phrase. */
function expectedPieces(content) {
  const lines = content.split('\n').map((l) => l.trim());
  const pieces = [];
  lines.forEach((raw, i) => {
    if (!raw || raw === '---' || isSeparator(raw) || REPLACED.test(raw)) return;
    const line = raw.replace(DROPPED_LABEL, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    if (line.startsWith('|')) {
      if (!isSeparator(lines[i + 1])) pieces.push(...line.split('|').slice(1, -1).map(squash));
    } else {
      pieces.push(...line.replace(/^(#{3,4}|[-*]|>|\d+\.) /, '').split(/\*\*|[,:;—–()"“”]| - |-- /).map(squash));
    }
  });
  return pieces.filter((p) => /[a-z0-9]/.test(p));
}

test('every published issue renders all of its prose and table cells', () => {
  assert.ok(issues.length > 0);
  for (const { file, content, text } of issues) {
    const page = squash(text);
    assert.deepEqual(expectedPieces(content).filter((p) => !page.includes(p)), [], file);
  }
});

test('no published issue shows raw markdown', () => {
  for (const { file, text } of issues) {
    assert.doesNotMatch(text, /\*\*|\]\(https?:|^\s*#{1,6} |^\s*\|.*\|/m, file);
  }
});

test('the December 20 Privacy Index keeps its paragraphs and Swaps row, in order and once', () => {
  const { text } = issues.find((i) => i.file === 'weekly-2026-12-20.md');
  const order = ['Pool (close of Dec 20 UTC)', 'Sapling and Orchard both kept shrinking', 'Labelled exchange wallets saw', 'Activity (Dec 14–20)', 'Cross-Chain Activity', '6,507', '$15.3M']
    .map((s) => { assert.equal(count(text, s), 1, s); return text.indexOf(s); });
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('a table under the first Privacy Index heading is not repeated above it', () => {
  const text = visible(render('## Zcash Privacy Index\n\n### Privacy Metrics\n\n| Metric | Now | 7d Ago | Change |\n|---|---|---|---|\n| **Score** | 31 | 29 | +2 |\n\n### Cross-Chain\n\n| Metric | Value |\n|---|---|\n| **Volume** | $5 |'));
  assert.equal(count(text, 'Score'), 1);
  assert.match(text, /7d Ago 29 · Change \+2/);
  assert.match(text, /Volume\s+\$5/);
});

test('leading prose survives in sections made of cards, and appears once', () => {
  for (const title of ['Top Stories', 'Ecosystem', 'Protocol & Development', 'Forum Highlights', 'Something Else']) {
    const text = visible(render(`## ${title}\n\nOpening line.\n\n### Card\n\nCard body.`));
    assert.equal(count(text, 'Opening line.'), 1, title);
    assert.equal(count(text, 'Card body.'), 1, title);
  }
  const bullets = visible(render('## Protocol & Development\n\nOpening line.\n\n- **One** — first\n\nClosing line.'));
  assert.equal(count(bullets, 'Opening line.'), 1);
  assert.equal(count(bullets, 'Closing line.'), 1);
});

test("a What's Ahead table without a header row keeps every date", () => {
  const text = visible(render("## What's Ahead\n|---|---|\n| **May 14** | First |\n| **TBD** | Second |"));
  for (const s of ['May 14', 'First', 'TBD', 'Second']) assert.ok(text.includes(s), s);
});

test('a table or list directly under a label line is rendered, not printed', () => {
  const html = render('## Something Else\n\nUnder review:\n| # | Grant |\n|---|---|\n| 1 | Alpha |\n\nDone:\n- Beta\n  continued\n- Gamma');
  assert.match(html, /<td>Alpha<\/td>/);
  assert.match(html, /<li>Beta continued<\/li><li>Gamma<\/li>/);
  assert.doesNotMatch(visible(html), /\|/);
});

test('issue bodies add no H1 and keep one anchor per section', () => {
  for (const { file, content } of issues) {
    const html = render(content);
    assert.doesNotMatch(html, /<h1\b/, file);
    for (const { id } of extractSections(content)) assert.equal(count(html, `id="${id}"`), 1, `${file}#${id}`);
  }
});
