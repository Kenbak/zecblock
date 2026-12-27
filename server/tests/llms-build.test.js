// Markdown page versions for language models (llms.txt, https://llmstxt.org).
// Runs against the mainnet production build so CI checks what is deployed:
// every page has a Markdown version, llms.txt links only to real documents,
// and each document's title and description match the page's own metadata.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const { parse } = require('next/dist/compiled/node-html-parser/index.js');

const root = path.resolve(__dirname, '../..');
const app = path.join(root, '.next/server/app');
assert.ok(fs.existsSync(path.join(app, 'llms.txt.body')), 'Run a mainnet `npm run build` before the llms build verification');

const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const body = file => fs.readFileSync(path.join(app, file), 'utf8');
const meta = file => JSON.parse(fs.readFileSync(path.join(app, file), 'utf8'));

function loadTs(file, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, Response, URL, process: { env: {} }, require: name => dependencies[name] ?? require(name) });
  return exports;
}
const sitemaps = require('./load-sitemaps');
const paths = loadTs('lib/llms/paths.ts', { '@/lib/sitemaps': sitemaps });

const llmsTxt = body('llms.txt.body');
// "- [Title](https://zecblock.com/path.md): description"
const entries = [...llmsTxt.matchAll(/^- \[([^\]]+)\]\(https:\/\/zecblock\.com(\/[^)]+\.md)\)(?:: (.*))?$/gm)]
  .map(([, title, markdownPath, description = '']) => ({ title, markdownPath, description }));
const byMarkdownPath = new Map(entries.map(entry => [entry.markdownPath, entry]));
const docFile = markdownPath => `llms-md/${markdownPath.slice(1, -3)}.body`;

// One pass, so an encoded ampersand is never decoded twice.
const ENTITIES = { '&amp;': '&', '&quot;': '"', '&#x27;': "'", '&#39;': "'", '&lt;': '<', '&gt;': '>' };
const decode = value => value.replace(/&(?:amp|quot|#x27|#39|lt|gt);/g, entity => ENTITIES[entity]);
const stripSuffix = title => title.replace(/\s*\|\s*ZecBlock$/, '');

test('llms.txt follows the format: H1, summary blockquote, H2 file lists, Optional last', () => {
  assert.match(llmsTxt, /^# ZecBlock\n\n> \S/);
  const headings = [...llmsTxt.matchAll(/^(#{1,6}) (.+)$/gm)].map(match => match[1] + ' ' + match[2]);
  assert.equal(headings[0], '# ZecBlock');
  assert.ok(headings.slice(1).every(heading => heading.startsWith('## ')), 'only H2 sections after the H1');
  assert.equal(headings.at(-1), '## Optional');
  assert.ok(entries.length >= 100, `expected every page to be listed, found ${entries.length}`);
  assert.equal(byMarkdownPath.size, entries.length, 'no duplicate links');
  // Small enough to read in one go; the detail lives behind the links.
  assert.ok(Buffer.byteLength(llmsTxt) < 64 * 1024, 'llms.txt stays compact');
});

test('every llms.txt link is a built Markdown document served as text/markdown', () => {
  for (const { markdownPath } of entries) {
    const file = docFile(markdownPath);
    assert.ok(fs.existsSync(path.join(app, file)), `${markdownPath} has no built document`);
    const headers = meta(file.replace(/\.body$/, '.meta')).headers;
    assert.match(headers['content-type'], /^text\/markdown; charset=utf-8$/, markdownPath);
    assert.match(headers.link, /<https:\/\/zecblock\.com\/llms\.txt>; rel="describedby"/, markdownPath);
    const doc = body(file);
    assert.match(doc, /^# \S/, `${markdownPath} starts with an H1`);
    assert.doesNotMatch(doc, /undefined|\[object Object\]|NaN/, markdownPath);
  }
  assert.ok(fs.existsSync(path.join(app, 'llms-full.txt.body')));
  const combined = entries.map(({ markdownPath }) => body(docFile(markdownPath)).trim()).join('\n\n---\n\n');
  assert.equal(body('llms-full.txt.body'), combined + '\n', 'llms-full.txt contains each complete document in order');
});

const jiti = require('jiti').createJiti(__filename, { alias: { '@': root }, fsCache: false });
const { getActiveResearchCategories, getAllResearch, researchTopicPath } = jiti('../../lib/research.ts');
const researchArticles = getAllResearch();
const research = researchArticles.map(article => `/research/${article.slug}`);
const researchTopics = getActiveResearchCategories(researchArticles).map(({ category }) => researchTopicPath(category.slug));
const scheduled = fs.readdirSync(path.join(root, 'content/research'))
  .filter(file => file.endsWith('.md')).map(file => `/research/${file.slice(0, -3)}`)
  .filter(page => !research.includes(page));
const researchPages = research.length ? ['/research', ...researchTopics, ...research] : [];

test('research Markdown mirrors follow published content', () => {
  assert.deepEqual(entries.filter(entry => /^\/research[./]/.test(entry.markdownPath))
    .map(entry => entry.markdownPath).sort(), researchPages.map(paths.markdownPathFor).sort());
  for (const page of researchPages) {
    const html = body(`${page.slice(1)}.html`);
    assert.ok(html.includes(`type="text/markdown" href="https://zecblock.com${page}.md"`));
    if (page !== '/research' && !page.startsWith('/research/topic/')) {
      assert.match(body(docFile(page + '.md')), /^## Sources$/m);
    }
  }
  for (const page of scheduled) {
    for (const file of ['research.html', 'research/rss.body', 'llms.txt.body', 'llms-full.txt.body']) {
      assert.doesNotMatch(body(file), new RegExp(`${page}(?![a-z0-9-])`), `${page} leaked in ${file}`);
    }
    assert.ok(!fs.existsSync(path.join(app, docFile(page + '.md'))));
    assert.ok(!fs.existsSync(path.join(app, page.slice(1) + '.html')));
  }
  const robots = research.length ? 'index, follow' : 'noindex, follow';
  assert.ok(body('research.html').includes(`name="robots" content="${robots}"`));
  assert.equal(body('newsletter.html').includes('href="/research"'), research.length > 0);
  assert.equal(body('about.html').includes('href="/research"'), research.length > 0);
});

test('static pages, charts, newsletter issues, published research and record guides have Markdown versions', () => {
  // The XML route test below checks which grant paths remain canonical after registration.
  const pages = [...sitemaps.CORE_PATHS, ...sitemaps.CONTENT_PATHS, ...sitemaps.TOOL_PATHS]
    .filter(page => !page.startsWith('/governance/retroactive-grants-')).map(page => page.split('?')[0]);
  const charts = [...read('lib/chart-catalog.ts').matchAll(/id: ?['`]([a-z0-9-]+)['`]/g)].map(match => `/charts/${match[1]}`);
  charts.push('/charts/protocol-commitments', '/charts/protocol-nullifiers');
  const issues = fs.readdirSync(path.join(root, 'content/newsletter')).filter(file => file.endsWith('.md')).map(file => `/newsletter/${file.slice(0, -3)}`);
  const templates = ['/tx/abc', '/block/1', '/address/t1abc', '/name/example'];
  for (const page of [...new Set([...pages, ...charts, ...issues, ...researchPages, ...templates])]) {
    assert.equal(paths.hasMarkdownVersion(page), true, `${page} must advertise a Markdown version`);
    assert.ok(byMarkdownPath.has(paths.markdownPathFor(page)), `${page} has no Markdown document (${paths.markdownPathFor(page)})`);
  }
});

// A new page needs a Markdown version, or an explicit reason here.
const NO_MARKDOWN = {
  '/blocks/latest': 'rewrite target of /blocks',
  '/txs/latest': 'rewrite target of /txs',
  '/chain': 'Crosslink feature network only',
  '/validators': 'Crosslink feature network only',
  '/finalizer/[pubkey]': 'Crosslink feature network only',
  '/learn/crosslink': 'noindex Crosslink guide',
  '/try-post-quantum': 'interactive in-browser signing tool, Bonsai Testnet and devnets only (noindex)',
  '/governance/[slug]': 'checked against the rendered core sitemap with registered ballots',
  '/charts/[slug]': 'covered per chart from the chart catalog',
  ...(research.length ? {} : { '/research': 'empty index is noindex until the first article' }),
  '/research/[slug]': 'covered per article from content/research',
  '/research/topic/[category]': 'covered per active topic from content/research',
  '/newsletter/[slug]': 'covered per issue from content/newsletter',
  '/mining/pool/[slug]': 'covered per indexed pool from the sitemap pool paths',
};

test('every page route has a Markdown version or a recorded reason not to', () => {
  const routes = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.name === 'page.tsx') routes.push(('/' + path.relative('app', dir)).replace(/\/$/, '') || '/');
    }
  };
  walk('app');
  for (const route of routes) {
    if (NO_MARKDOWN[route]) continue;
    const sample = route.replace(/\[[^\]]+\]/g, 'x');
    assert.ok(paths.hasMarkdownVersion(sample) && byMarkdownPath.has(paths.markdownPathFor(sample)),
      `${route} has no Markdown version: add it to lib/llms/docs.ts or record why in NO_MARKDOWN`);
  }
});

test('Markdown titles and descriptions match the pages’ own metadata', () => {
  const sources = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (/^(page|layout)\.tsx$/.test(entry.name)) sources.push(read(path.join(dir, entry.name)));
    }
  };
  walk('app');
  const source = sources.join('\n').replace(/\\'/g, "'");
  // Grant round pages build their metadata from live proposal counts.
  const dynamicMetadata = new Set(['/governance/retroactive-grants-q4-2026.md', '/governance/retroactive-grants-q3-2026.md']);
  for (const page of [...sitemaps.CORE_PATHS, ...sitemaps.CONTENT_PATHS, ...sitemaps.TOOL_PATHS, ...researchPages]) {
    const clean = page.split('?')[0];
    if (clean.startsWith('/charts/')) continue; // From the chart catalog by construction.
    if (dynamicMetadata.has(paths.markdownPathFor(clean))) continue;
    const entry = byMarkdownPath.get(paths.markdownPathFor(clean));
    const html = path.join(app, clean === '/' ? 'index.html' : `${clean.slice(1)}.html`);
    if (fs.existsSync(html)) {
      const page = fs.readFileSync(html, 'utf8');
      assert.equal(entry.title, stripSuffix(decode(page.match(/<title>([^<]*)<\/title>/)[1])), `${clean} title`);
      const description = decode(page.match(/<meta name="description" content="([^"]*)"/)[1]);
      if (research.includes(clean)) {
        assert.equal(entry.description, '', 'article summaries live behind the link');
        assert.ok(body(docFile(entry.markdownPath)).includes(`> ${description}\n`), clean);
        assert.ok(body(docFile('/research.md')).includes(description), clean);
      } else {
        assert.equal(entry.description, description, `${clean} description`);
      }
    } else {
      // Rendered per request: the description must appear in the page source.
      assert.ok(source.includes(entry.description), `${clean} description differs from its page metadata`);
    }
  }
});

test('pages link to their Markdown version and llms.txt', () => {
  const home = fs.readFileSync(path.join(app, 'index.html'), 'utf8');
  assert.match(home, /<link rel="alternate" type="text\/markdown" href="https:\/\/zecblock\.com\/index\.md"\/>/);
  assert.match(home, /<link rel="describedby" href="\/llms\.txt"\/>/);
  for (const page of [home, body('docs.html'), body('docs/mcp.html')]) {
    const footer = page.match(/<footer\b[^>]*>[\s\S]*?<\/footer>/)?.[0] ?? '';
    assert.match(footer, /<a [^>]*href="\/llms\.txt"[^>]*>AI &amp; Agent Documentation<\/a>/);
  }
  const about = fs.readFileSync(path.join(app, 'about.html'), 'utf8');
  assert.match(about, /<link rel="alternate" type="text\/markdown" href="https:\/\/zecblock\.com\/about\.md"\/>/);
  const config = read('next.config.ts');
  assert.match(config, /source: '\/:path\(\.\+\)\\\\\.md',\s*destination: '\/llms-md\/:path'/);
});

test('Markdown documents carry no server-side API origin', () => {
  for (const file of ['llms.txt.body', 'llms-full.txt.body']) {
    const text = body(file);
    for (const url of text.matchAll(/https?:\/\/[^\s)`>]+/g)) {
      assert.doesNotMatch(url[0], /localhost|127\.0\.0\.1|\.internal|:\d{4,5}\//, `${file}: ${url[0]}`);
    }
  }
});

test('/docs.md leads with a keyless quickstart and docs/zcash-api.md matches it', async () => {
  const docs = body('llms-md/docs.body');
  const quickstart = docs.indexOf('## Quickstart');
  assert.ok(quickstart > 0 && quickstart < docs.indexOf('## Endpoints'), 'quickstart before the endpoint list');
  assert.match(docs, /no API key/);
  assert.match(docs, /curl 'https:\/\/api\.zecblock\.com\/v1\/blocks\?limit=5'/);
  assert.ok(docs.indexOf('### Blocks') < docs.indexOf('### Zift (Ask API)'), 'chain data before Zift');
  assert.match(llmsTxt, /^Zcash API: https:\/\/api\.zecblock\.com\/v1 .*no API key/m);
  const { HEADER, referenceBody } = await import(path.join(root, 'scripts/write-api-markdown.mjs'));
  assert.equal(read('docs/zcash-api.md'), `${HEADER}\n${referenceBody(docs)}\n`, 'docs/zcash-api.md is stale: run `npm run docs:api` after a mainnet build');
});

test('API docs render the captured mainnet examples and share client guidance with Markdown', () => {
  const html = body('docs.html');
  const markdown = body('llms-md/docs.body');
  assert.equal(html.match(/<h1\b/g)?.length, 1);
  const examples = require('../api/v1/openapi-examples.json');
  assert.equal(html.match(/<summary>Example response/g)?.length, Object.keys(examples).length);
  for (const { response } of Object.values(examples)) {
    assert.equal(response.meta.network, 'mainnet');
    assert.ok(html.includes(response.meta.generatedAt.slice(0, 10)));
    const excerpt = JSON.stringify(response, null, 2).slice(0, 100).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll("'", '&#x27;');
    assert.ok(html.includes(excerpt), 'missing captured response');
  }
  for (const text of [html, markdown]) {
    for (const value of ['wss://api.zecblock.com', 'chain_tip', 'new_block', 'mempool_tx', 'mempool_removed',
      '600 per minute', '120 per minute', '5 per minute', '3 per minute', '10 per minute', '50 per client',
      'broadcast-unconfirmed', 'amountZec', 'Browser verification']) assert.ok(text.includes(value), value);
    assert.doesNotMatch(text, /Endpoint-specific filter or range|Amounts are in zatoshis|V1_SCAN_|--rebuild/);
  }
});

test('legal Markdown contains all visible sections, paragraphs, list items, links and dates', () => {
  for (const [slug, count] of [['privacy-policy', 9], ['terms', 10]]) {
    const html = parse(body(`${slug}.html`));
    const sections = html.querySelector('.prose-legal');
    const markdown = body(docFile(`/${slug}.md`));
    const links = new Set(sections.querySelectorAll('a').map(link => link.getAttribute('href')));
    assert.ok(links.has('https://x.com/zecblock'));
    if (slug === 'terms') assert.ok(links.has('/privacy-policy'));
    const text = markdown.replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    assert.equal((markdown.match(/^## /gm) ?? []).length, count);
    assert.equal(sections.querySelectorAll('section').length, count);
    const updated = html.querySelectorAll('span').find(span => span.text.startsWith('Last updated: '));
    assert.ok(updated && markdown.includes(updated.text));
    const blocks = sections.querySelectorAll('h2, p, li');
    assert.ok(blocks.length > count * 2);
    for (const block of blocks) {
      const prefix = block.tagName === 'H2' ? '## ' : block.tagName === 'LI' ? '- ' : '';
      assert.ok(text.includes(prefix + block.text), block.text);
    }
    for (const href of links) {
      assert.ok(markdown.includes(`](${new URL(href, 'https://zecblock.com').href})`), href);
    }
    assert.doesNotMatch(markdown, /Live Zcash data/);
  }
});

test('chart guides describe actual source fields, availability, display units and supported ranges', () => {
  const chart = id => body(docFile(`/charts/${id}.md`));
  assert.match(chart('fees'), /Median in mZEC equals `median` multiplied by 0\.00001/);
  assert.match(chart('sopr'), /Only transparent spends/);
  assert.match(chart('pool-balances'), /verified coverage/);
  assert.match(chart('confirmation-waits'), /seven recorded days/);
  assert.match(chart('flow-volume'), /API and CSV retain the positive amount/);
  assert.match(chart('mvrv'), /Missing values appear as gaps/);
  assert.match(chart('mvrv'), /\?range=/);
  for (const id of ['mining-distribution', 'difficulty']) {
    assert.doesNotMatch(chart(id), /\?range=/);
    assert.match(chart(id), /fixed window/);
  }
});

// Exercise the route handlers with the same deterministic trusted directory.
// CI must catch runtime-only sitemap additions even during an upstream outage.
function publicationRoutes(rounds, network = 'mainnet', getDiscoverableResearch = async () => researchArticles) {
  const governance = jiti('../../lib/governance.ts');
  const ballots = jiti('../../lib/llms/governance.ts');
  const site = 'https://zecblock.com';
  const imports = {
    '@/lib/seo': { getNetwork: () => network, getBaseUrl: () => site },
    '@/lib/sitemaps': sitemaps,
    '@/lib/llms/paths': paths,
    '@/lib/llms/docs': jiti('../../lib/llms/docs.ts'),
    '@/lib/llms/governance': { ...ballots, getLlmsRounds: async () => rounds && rounds.map(ballots.ballotFromRound) },
    '@/lib/governance': governance,
    '@/lib/governance-data': {
      getGovernanceCatalog: async () => ({
        votes: (rounds ?? []).map(round => ({ round, href: governance.roundHref(round) })),
        unavailable: !rounds, checkedAt: Date.now(),
      }),
    },
    '@/lib/newsletter': jiti('../../lib/newsletter'),
    '@/lib/research': { getDiscoverableResearch },
    '@/lib/refresh-cache': jiti('../../lib/refresh-cache.ts'),
    '@/lib/api-client': {}, '@/lib/zns': {},
    'next/cache': { unstable_cache: fn => fn },
  };
  const markdown = loadTs('app/llms-md/[...path]/route.ts', imports);
  const child = loadTs('app/sitemaps/[slug]/route.ts', imports);
  return {
    index: loadTs('app/llms.txt/route.ts', imports).GET,
    full: loadTs('app/llms-full.txt/route.ts', imports).GET,
    sitemap: loadTs('app/sitemap.xml/route.ts', imports).GET,
    child: slug => child.GET(null, { params: Promise.resolve({ slug }) }),
    params: markdown.generateStaticParams,
    mirror: file => markdown.GET(null, { params: Promise.resolve({ path: paths.markdownRouteSegments(file) }) }),
  };
}

function ballot(id, discussion = '') {
  const { roundSchema } = jiti('../../lib/governance.ts');
  return roundSchema.parse({
    vote_round_id: Buffer.from(id, 'hex').toString('base64'),
    title: 'Untrusted title\n## Untrusted heading', description: '[injected](https://untrusted.invalid/)',
    discussion_url: discussion, status: 1, vote_end_time: 1800000000,
    snapshot_height: 3700000, snapshot_blockhash: Buffer.alloc(32).toString('base64'),
    proposals: [{ id: 1, title: 'Untrusted proposal', options: [{ label: 'Untrusted option' }] }],
  });
}

test('the actual mainnet sitemap and Markdown outputs agree as grants register and split', async () => {
  const { GRANT_ROUNDS } = jiti('../../lib/grant-rounds.ts');
  const single = GRANT_ROUNDS.find(grant => !grant.splitBallots);
  const split = GRANT_ROUNDS.find(grant => grant.splitBallots);
  const { NU7_ROUND_ID } = jiti('../../lib/nu7-vote-results.ts');
  const one = 'a'.repeat(64), two = 'b'.repeat(64), other = 'c'.repeat(64);
  const rounds = [ballot(NU7_ROUND_ID), ballot(one, single.source), ballot(two, split.source), ballot(other)];
  const routes = publicationRoutes(rounds);
  const files = text => [...text.matchAll(/<loc>https:\/\/zecblock\.com([^<]+)<\/loc>/g)].map(match => match[1]);
  const pages = [];
  for (const file of files(await routes.sitemap().text())) {
    const slug = file.match(/^\/sitemap-(.+)\.xml$/)[1];
    const response = await routes.child(slug);
    assert.equal(response.status, 200);
    pages.push(...files(await response.text()));
  }
  assert.ok(pages.includes('/governance/' + one));
  assert.ok(pages.includes('/governance/' + split.slug));
  assert.ok(!pages.includes('/governance/' + single.slug));
  const expected = new Set([...pages.map(paths.markdownPathFor), ...Object.values(paths.MARKDOWN_TEMPLATES)]);
  const index = await (await routes.index()).text();
  const links = [...index.matchAll(/^- \[.+?\]\(https:\/\/zecblock\.com(\/[^)]+\.md)\)/gm)].map(m => m[1]);
  assert.deepEqual(links.sort(), [...expected].sort());
  assert.deepEqual(Array.from(await routes.params(), ({ path }) => '/' + path.join('/') + '.md').sort(), links);
  for (const page of pages) assert.ok(paths.hasMarkdownVersion(page), page);
  const full = await (await routes.full()).text();
  for (const id of [one, two, other]) {
    const path = '/governance/' + id;
    const response = await routes.mirror(path + '.md');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/markdown/);
    assert.ok(response.headers.get('link').includes(`<https://zecblock.com${path}>; rel="canonical"`));
    const doc = await response.text();
    assert.ok(doc.includes('/vote-summary/' + id));
    assert.ok(doc.includes('/block/3700000'));
    assert.ok(full.includes(doc.trim()));
  }
  assert.doesNotMatch(index + full, /Untrusted|untrusted\.invalid/);
  const alias = '/governance/' + single.slug + '.md';
  const redirect = await routes.mirror(alias);
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), `https://zecblock.com/governance/${one}.md`);
  assert.equal((await routes.mirror(`/governance/${'d'.repeat(64)}.md`)).status, 404);
  // A fresh directory in the same process changes the documents immediately.
  assert.equal((await publicationRoutes([]).mirror(alias)).status, 200);
  const more = publicationRoutes([...rounds, ballot('d'.repeat(64), split.source)]);
  const refreshed = await (await more.index()).text();
  assert.ok(refreshed.includes(`/governance/${'d'.repeat(64)}.md`));
  assert.ok(refreshed.includes(`/governance/${split.slug}.md`));
});

test('a same-day research release updates discovery while the ballot directory stays unchanged', async () => {
  const id = 'b'.repeat(64);
  const article = { ...researchArticles[0], slug: 'scheduled-llms-fixture' };
  let ready = false;
  const routes = publicationRoutes([ballot(id)], 'mainnet', async () => ready ? [article] : []);
  for (const published of [false, true]) {
    ready = published;
    const index = await (await routes.index()).text();
    const full = await (await routes.full()).text();
    const content = await (await routes.child('content')).text();
    const researchIndex = await routes.mirror('/research.md');
    assert.ok(index.includes(`/governance/${id}.md`));
    assert.ok(full.includes(`/governance/${id}`));
    for (const output of [index, full, content, await researchIndex.text()]) {
      assert.equal(output.includes(`/research/${article.slug}`), published);
    }
  }
});

test('unknown, unavailable and non-mainnet ballots have distinct responses', async () => {
  const file = `/governance/${'d'.repeat(64)}.md`;
  const offline = publicationRoutes(null);
  const unavailable = await offline.mirror(file);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('cache-control'), 'no-store');
  assert.equal((await offline.mirror('/governance/invalid.md')).status, 404);
  assert.equal((await offline.mirror('/charts/mvrv.md')).status, 200);
  const { reviewedBallots } = jiti('../../lib/llms/governance.ts');
  const index = await (await offline.index()).text();
  for (const { href } of reviewedBallots) {
    const path = href + '.md';
    assert.ok(index.includes(`(https://zecblock.com${path})`), href);
    assert.ok(byMarkdownPath.has(path), href);
    const response = await offline.mirror(path);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), body(docFile(path)));
    assert.ok(meta(docFile(path).replace(/\.body$/, '.meta')).headers.link.includes(`<https://zecblock.com${href}>; rel="canonical"`));
  }
  assert.ok(!byMarkdownPath.has('/governance/retroactive-grants-q3-2026.md'));
  assert.ok(byMarkdownPath.has('/governance/retroactive-grants-q4-2026.md'));
  // When the live directory is available it decides membership, including removals.
  assert.equal((await publicationRoutes([]).mirror(reviewedBallots[0].href + '.md')).status, 404);
  for (const network of ['testnet', 'crosslink-testnet']) {
    const routes = publicationRoutes([ballot('d'.repeat(64))], network);
    assert.equal((await routes.mirror(file)).status, 404);
    assert.equal((await routes.index()).status, 404);
    assert.equal((await routes.full()).status, 404);
    assert.equal((await routes.params()).length, 0);
  }
});
