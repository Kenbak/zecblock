const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');
const { renderToStaticMarkup: render } = require('react-dom/server');

function load(file, imports = {}, env = {}) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    },
  });
  const exports = {};
  new Function('exports', 'require', 'process', outputText)(
    exports, name => imports[name] ?? require(name), { env, cwd: process.cwd },
  );
  return exports;
}

const slug = 'reading-block-times';
const fixture = fs.readFileSync(`server/tests/fixtures/research/${slug}.md`, 'utf8');
const base = 'https://zecblock.com';
const frontmatter = load('lib/newsletter/frontmatter.ts');
const research = load('lib/research.ts', { './newsletter/frontmatter': frontmatter });
const article = research.parseResearchArticle(slug, fixture);
const sitemap = load('lib/sitemaps.ts');
const paths = load('lib/llms/paths.ts', { '@/lib/sitemaps': sitemap });
const feed = load('lib/article-feed.ts');
const inline = load('lib/newsletter/inline.ts');

function pageImports(articles, network = 'mainnet') {
  const seo = load('lib/seo.ts', {
    '@/lib/network': { getConfiguredNetwork: () => network, isBonsaiTestnet: () => false },
    '@/lib/llms/paths': paths,
    '@/lib/api-client': {}, '@/lib/api-config': {}, '@/lib/server-fetch': {},
  });
  return {
    '@/lib/seo': seo,
    '@/lib/research': { ...research, getAllResearch: () => articles },
    '@/lib/newsletter/inline': inline,
    '@/components/ArticleSchema': load('components/ArticleSchema.tsx', { '@/lib/seo': seo }),
    '@/lib/article-feed': feed,
    '../../newsletter/newsletter.css': {},
  };
}

function checkSchema(html, published) {
  const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1]);
  assert.equal(schema['@type'], 'Article');
  assert.equal(schema.datePublished, new Date(published).toISOString());
  for (const role of ['author', 'publisher']) assert.deepEqual(schema[role], { '@id': base + '/#organization' });
  assert.equal(schema.isPartOf['@id'], base + '/#website');
  return schema;
}

test('Weekly uses the publication instant or falls back to the cover week across both loaders, HTML, RSS and sitemap', async () => {
  const date = '2026-12-20';
  for (const published of [undefined, '2026-12-21', '2026-12-21T09:10:11Z']) {
    const title = 'Network changes — Weekly #40';
    const raw = `---\ntitle: "${title}"\ndate: ${date}\n${published ? 'published: ' + published + '\n' : ''}---\nBody`;
    const newsletter = load('lib/newsletter/index.ts', {
      fs: { existsSync: () => true, readdirSync: () => ['weekly.md'], readFileSync: () => raw },
      './frontmatter': frontmatter, './parser': { extractSections: () => [] }, './inline': inline, './tables': {},
    });
    const expected = published ?? date;
    const issues = newsletter.getAllNewsletters();
    assert.equal(issues[0].published, expected);
    assert.deepEqual(newsletter.getNewsletter('weekly'), issues[0]);
    const imports = {
      ...pageImports([]), '@/lib/newsletter': newsletter,
      '@/components/newsletter/NewsletterContent': { NewsletterContent: () => null },
    };
    const props = { params: Promise.resolve({ slug: 'weekly' }) };
    const page = load('app/newsletter/[slug]/page.tsx', imports);
    assert.equal((await page.generateMetadata(props)).title, title + ' | ZecBlock');
    const html = render(await page.default(props));
    assert.match(html, /<h1[^>]*>Network changes — Weekly #40<\/h1>/);
    assert.match(html, /Sunday, December 20, 2026/);
    assert.equal(checkSchema(html, expected).headline, title);
    const rss = await load('app/newsletter/rss/route.ts', imports).GET();
    assert.ok((await rss.text()).includes(`<pubDate>${new Date(expected).toUTCString()}</pubDate>`));
    const entries = sitemap.getStaticSitemapEntries('content', base, issues);
    for (const path of ['/newsletter', '/newsletter/weekly']) {
      assert.equal(entries.find(item => item.url === base + path).lastModified.getTime(), Date.parse(expected));
    }
  }
  const archive = sitemap.getStaticSitemapEntries('content', base, [
    { slug: 'newer', date }, { slug: 'older', date: '2026-12-13', published: '2026-12-21T11:30:00+00:00' },
  ]);
  assert.equal(archive.find(item => item.url === base + '/newsletter').lastModified.toISOString(), '2026-12-21T11:30:00.000Z');
  assert.throws(() => frontmatter.parseNewsletterSource('---\npublished: 2026-02-30\n---\nBody'));
});

test('research rejects malformed metadata, invalid dates, empty bodies and reserved slugs', () => {
  assert.deepEqual(article.tags, ['blocks', 'network']);
  for (const bad of [
    fixture.replace(/^title:.*$/m, 'title: " "'), fixture.replace(/^summary:.*$/m, ''),
    fixture.replace(/^published:.*$/m, ''), fixture.replace('2026-12-21', '2026-02-30'),
    fixture.replace('11:30:00Z', '11:30:00'), fixture.replace('11:30:00Z', '11:30:00+02:00'), fixture.replace('2026-12-22', '2026-12-10'),
    fixture.replace('sources:', 'unknown:'), fixture.replace(/sources:[\s\S]*?tags:/, 'sources: []\ntags:'),
    fixture.replace('https://', 'javascript:'), fixture.replace('label:', 'name:'),
    fixture.replace('tags:', 'tag:'), fixture.replace('[blocks, network]', 'network'),
    fixture.split('## Reading')[0], 'No metadata',
  ]) assert.throws(() => research.parseResearchArticle(slug, bad));
  for (const bad of ['rss', '../example', 'two words']) assert.throws(() => research.parseResearchArticle(bad, fixture));
  const sources = { 'older.md': fixture.replace('2026-12-21', '2026-12-01'), 'newer.md': fixture };
  const loader = load('lib/research.ts', {
    './newsletter/frontmatter': frontmatter,
    'node:fs': { existsSync: () => true, readdirSync: () => Object.keys(sources), readFileSync: path => sources[path.split('/').pop()] },
  });
  assert.deepEqual(loader.getAllResearch().map(item => item.slug), ['newer', 'older']);
  sources['broken.md'] = 'Body';
  assert.throws(() => loader.getAllResearch(), /broken.md/);
  research.getAllResearch(); // Also validate the actual content directory.
});

test('empty research is noindex, unlisted and absent from the newsletter and navigation', () => {
  const imports = pageImports([]);
  const index = load('app/research/page.tsx', imports);
  assert.equal(index.metadata.robots.index, false);
  assert.equal(index.metadata.robots.follow, true);
  assert.equal(index.metadata.alternates.types, undefined);
  assert.match(render(index.default()), /No research articles/);
  assert.ok(!sitemap.getStaticSitemapEntries('content', base, []).some(item => item.url.includes('/research')));
  for (const hasArticles of [false, true]) {
    const nav = load('lib/navigation.ts', {}, { NEXT_PUBLIC_HAS_RESEARCH: String(hasArticles) });
    const links = nav.getNavigation('mainnet').flatMap(category => category.items.map(item => item.href));
    assert.equal(links.includes('/research'), hasArticles);
    if (hasArticles) assert.equal(links[links.indexOf('/newsletter') + 1], '/research');
    const weekly = load('app/newsletter/page.tsx', {
      ...pageImports(hasArticles ? [article] : []), '@/lib/newsletter': { getAllNewsletters: () => [] },
    });
    assert.equal(render(weekly.default()).includes('href="/research"'), hasArticles);
  }
});

test('published research has network-aware metadata, semantic markup, citations and correct feed and modification dates', async () => {
  const props = { params: Promise.resolve({ slug }) };
  for (const [network, origin] of [['mainnet', base], ['testnet', 'https://testnet.zecblock.com'], ['crosslink-testnet', 'https://crosslink.zecblock.com']]) {
    const imports = pageImports([article], network);
    const index = load('app/research/page.tsx', imports);
    const page = load('app/research/[slug]/page.tsx', imports);
    assert.deepEqual(page.generateStaticParams(), [{ slug }]);
    const metadata = await page.generateMetadata(props);
    for (const [meta, path] of [[index.metadata, '/research'], [metadata, '/research/' + slug]]) {
      assert.equal(meta.robots.index, network === 'mainnet');
      assert.equal(meta.robots.follow, true);
      assert.equal(meta.alternates.canonical, origin + path);
      assert.equal(meta.alternates.types?.['text/markdown'], network === 'mainnet' ? origin + path + '.md' : undefined);
      assert.equal(meta.openGraph.url, origin + path);
      assert.equal(meta.twitter.title, meta.title);
    }
    if (network !== 'mainnet') continue;
    assert.ok(render(index.default()).includes(article.summary));
    const html = render(await page.default(props));
    assert.equal(html.match(/<h1\b/g).length, 1);
    for (const tag of ['h2', 'h3', 'table', 'th', 'td', 'ul', 'ol', 'blockquote', 'code']) assert.match(html, new RegExp(`<${tag}\\b`));
    assert.match(html, /href="\/network\/block-speed"/);
    assert.match(html, /Published December 21, 2026/);
    assert.match(html, /Updated December 22, 2026/);
    assert.match(html, /Sources<\/h2>.*href="https:\/\/zecblock.com\/network\/block-speed"/);
    const schema = checkSchema(html, article.published);
    assert.equal(schema.dateModified, new Date(article.updated).toISOString());
    assert.equal(schema.url, metadata.alternates.canonical);
    const rss = load('app/research/rss/route.ts', imports).GET();
    assert.ok((await rss.text()).includes('<pubDate>Mon, 21 Dec 2026 11:30:00 GMT</pubDate>'));
  }
  for (const updated of [article.updated, undefined]) {
    const entries = sitemap.getStaticSitemapEntries('content', base, [], [{ ...article, updated }]);
    for (const path of ['/research', '/research/' + slug]) {
      assert.equal(entries.find(item => item.url === base + path).lastModified.getTime(), Date.parse(updated ?? article.published));
    }
  }
});

test('research renders fenced code escaped and with its indentation', () => {
  const html = inline.researchMarkdown('Intro\n\n```\nSELECT a\n  FROM <b>\n```\n\nAfter');
  assert.match(html, /<pre[^>]*><code[^>]*>SELECT a\n {2}FROM &lt;b&gt;<\/code><\/pre>/);
  assert.match(html, /After/);
  assert.doesNotMatch(html, /```/);
});
