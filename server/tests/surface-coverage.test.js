'use strict';

// A new page must be reachable (menu, footer and site search), listed in the
// sitemap and known to Zift, or say here why not. Markdown versions have the
// same check in llms-build.test.js; ask-evidence.test.js checks that every menu
// page has a written Zift guide.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');
function load(file) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(module, module.exports, require);
  return module.exports;
}

// Optional menu items are switched on, so each page is checked as published.
const before = { ...process.env };
process.env.NEXT_PUBLIC_HAS_RESEARCH = 'true';
process.env.NEXT_PUBLIC_NETWORK_VARIANT = 'bonsai-testnet';
const { getNavigation } = load('lib/navigation.ts');
const menu = ['mainnet', 'testnet', 'crosslink'].flatMap(network => getNavigation(network, 'footer'))
  .flatMap(category => category.items.map(item => item.href));
for (const key of ['NEXT_PUBLIC_HAS_RESEARCH', 'NEXT_PUBLIC_NETWORK_VARIANT']) {
  if (before[key] === undefined) delete process.env[key];
  else process.env[key] = before[key];
}
const { getStaticSitemapEntries, STATIC_SITEMAP_SLUGS } = require('./load-sitemaps');
const sample = { slug: 'example', date: '2026-01-04', published: '2026-01-04' };
const evergreenSample = { slug: 'guide', category: 'privacy', reviewed: '2026-01-04', releaseAt: '2026-01-04' };
const sitemap = STATIC_SITEMAP_SLUGS.flatMap(slug => getStaticSitemapEntries(slug, '', [sample], [sample, evergreenSample]))
  .map(entry => entry.url.split('?')[0]);
const { describePage } = require('../../lib/ask/pages');

const routes = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (entry.isDirectory()) walk(path.join(dir, entry.name));
    else if (entry.name === 'page.tsx') routes.push(('/' + path.relative('app', dir)).replace(/\/$/, '') || '/');
  }
})('app');

const RECORD = 'record page: found through links, kept out of the default sitemap';
const CROSSLINK = 'Crosslink page, noindex';
const REWRITE = 'served at its parent URL';
const EXEMPT = {
  menu: {
    '/': 'the logo links home',
    '/blocks/latest': REWRITE,
    '/txs/latest': REWRITE,
    '/docs/mcp': 'linked from /docs',
    '/docs/zcash-apis': 'linked from /docs',
    '/docs/dataset': 'linked from /docs',
    '/governance/nu7': 'linked from /governance',
    '/governance/nu7-1-miner-poll': 'linked from /governance',
    '/governance/sapling-pause-miner-poll': 'linked from /governance',
    '/mempool/live': 'linked from /mempool',
    '/network/attestations': 'linked from /network',
    '/quantum/exposed': 'linked from /quantum',
    '/privacy-policy': 'linked from /terms',
    '/terms': 'linked from the footer',
  },
  sitemap: {
    '/blocks/latest': REWRITE,
    '/txs/latest': REWRITE,
    '/chain': CROSSLINK,
    '/validators': CROSSLINK,
    '/learn/crosslink': CROSSLINK,
    '/finalizer/[pubkey]': CROSSLINK,
    '/try-post-quantum': 'testnet page, noindex',
    '/address/[address]': RECORD,
    '/block/[height]': RECORD,
    '/name/[name]': RECORD,
    '/tx/[txid]': RECORD,
  },
  zift: {
    '/chain': CROSSLINK,
    '/validators': CROSSLINK,
    '/learn/crosslink': CROSSLINK,
    '/finalizer/[pubkey]': CROSSLINK,
    '/try-post-quantum': 'testnet page; Zift answers about mainnet',
  },
};

const SAMPLES = {
  '/address/[address]': `/address/${'a'.repeat(35)}`,
  '/block/[height]': '/block/1',
  '/name/[name]': '/name/example',
  '/tx/[txid]': `/tx/${'a'.repeat(64)}`,
};
const matching = (paths, route) => {
  if (!route.includes('[')) return paths.find(item => item === route);
  const pattern = new RegExp(`^${route.replace(/\[[^\]]+\]/g, '[^/]+')}$`);
  return paths.find(item => pattern.test(item) && !routes.includes(item));
};
const SURFACES = {
  menu: { covers: route => route.includes('[') || matching(menu, route), fix: 'add it to lib/navigation.ts, which also feeds site search' },
  sitemap: { covers: route => matching(sitemap, route), fix: 'add it to lib/sitemaps.ts' },
  zift: {
    covers: route => describePage(SAMPLES[route] || matching(sitemap, route) || route, sample.slug).id !== 'explorer',
    fix: 'add it to lib/ask/pages.js with a guide in server/api/v1/lib/ask-page-guides.js',
  },
};

for (const [name, { covers, fix }] of Object.entries(SURFACES)) {
  test(`every page is covered by the ${name} or has a reason not to be`, () => {
    const missing = routes.filter(route => !covers(route));
    assert.deepEqual(missing.filter(route => !EXEMPT[name][route]), [], `${fix}, or record why not in EXEMPT.${name}`);
    assert.deepEqual(Object.keys(EXEMPT[name]).filter(route => !missing.includes(route)), [], 'exemptions that no longer apply');
  });
}

const minerPolls = fs.readFileSync(path.join(root, 'lib/miner-poll.ts'), 'utf8');
const listedPolls = minerPolls.match(/MINER_POLLS: readonly MinerPoll\[\] = \[([^\]]+)\]/)[1].split(',').map(name => name.trim());
const MINER_POLL_PATHS = listedPolls.map(name => minerPolls.match(new RegExp(`const ${name}: MinerPoll = \\{[^}]*?path: '([^']+)'`))[1]);

test('a page left out of the menu is still linked from the page named in its reason', () => {
  for (const [route, reason] of Object.entries(EXEMPT.menu)) {
    const parent = reason.match(/^linked from (\/\S+)$/)?.[1];
    if (!parent) continue;
    const dir = path.join(root, 'app', parent);
    const sources = fs.readdirSync(dir).filter(file => file.endsWith('.tsx')).map(file => fs.readFileSync(path.join(dir, file), 'utf8'));
    // The governance hub links every poll in MINER_POLLS through its `path`.
    const listed = sources.some(source => source.includes('MINER_POLLS.map')) && MINER_POLL_PATHS.includes(route);
    const legalLink = parent === '/terms' && load('lib/llms/legal.ts').terms.sections.some(section =>
      section.paragraph?.some(part => part.href === route));
    assert.ok(listed || legalLink || sources.some(source => source.includes(route)), `${route} is not linked from ${parent}`);
  }
});

test('every sitemap path maps to a public page, with no duplicates or filter variants', () => {
  const paths = STATIC_SITEMAP_SLUGS.flatMap(slug =>
    getStaticSitemapEntries(slug, '', [sample], [sample, evergreenSample]).map(entry => entry.url));
  assert.equal(new Set(paths).size, paths.length, 'duplicate URL in the combined sitemap');
  for (const url of paths) {
    const [pathname] = url.split('?');
    assert.ok(!url.includes('?') || url === '/txs?type=shielded', url);
    assert.ok(!url.includes('#') && !url.includes('//'), url);
    assert.ok(routes.some(route => !EXEMPT.sitemap[route] && matching([pathname], route)), url);
  }
});

test('the sitemap only advertises eligible pool pages, regardless of recent blocks', () => {
  const { QUALITY_SLUGS, NOINDEX_POOL_SLUGS } = load('lib/zcashmining.ts');
  const expected = Object.keys(QUALITY_SLUGS).filter(slug => !NOINDEX_POOL_SLUGS.has(slug));
  assert.deepEqual(sitemap.filter(url => url.startsWith('/mining/pool/')).sort(),
    expected.map(slug => '/mining/pool/' + slug).sort());
});

test('the full content sitemap includes each published issue, released article and active topic once', () => {
  const loadModule = require('jiti').createJiti(__filename, { fsCache: false });
  const { getAllNewsletters } = loadModule('../../lib/newsletter/index.ts');
  const { getAllResearch, getActiveResearchCategories } = loadModule('../../lib/research.ts');
  const issues = getAllNewsletters();
  const articles = getAllResearch();
  const entries = getStaticSitemapEntries('content', '', issues, articles);
  const actual = entries.map(entry => entry.url)
    .filter(path => path.startsWith('/newsletter/') || path === '/research' || path.startsWith('/research/'));
  const expected = [
    ...issues.map(issue => '/newsletter/' + issue.slug),
    ...(articles.length ? ['/research'] : []),
    ...articles.map(article => '/research/' + article.slug),
    ...getActiveResearchCategories(articles).map(({ category }) => '/research/topic/' + category.slug),
  ];
  assert.deepEqual(actual.sort(), expected.sort());
  assert.equal(new Set(actual).size, actual.length);
});
