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
const sitemap = require('./load-sitemaps');
const paths = load('lib/llms/paths.ts', { '@/lib/sitemaps': sitemap });
const feed = load('lib/article-feed.ts');
const inline = load('lib/newsletter/inline.ts');

const sectionHeader = load('components/ui/SectionHeader.tsx');
const researchBreadcrumb = load('app/research/ResearchBreadcrumb.tsx');
const researchSearch = load('app/research/ResearchSearch.tsx');

function pageImports(articles, network = 'mainnet') {
  const seo = load('lib/seo.ts', {
    '@/lib/network': { getConfiguredNetwork: () => network, isBonsaiTestnet: () => false },
    '@/lib/llms/paths': paths,
    '@/lib/api-client': {}, '@/lib/api-config': {}, '@/lib/server-fetch': {},
  });
  return {
    '@/lib/seo': seo,
    '@/lib/research': { ...research, getAllResearch: () => articles, getDiscoverableResearch: async () => articles },
    '@/lib/newsletter/inline': inline,
    '@/components/ArticleSchema': load('components/ArticleSchema.tsx', { '@/lib/seo': seo }),
    '@/components/ui/SectionHeader': sectionHeader,
    '@/lib/article-feed': feed,
    './ResearchSearch': researchSearch,
    '../ResearchBreadcrumb': researchBreadcrumb,
    '../../ResearchBreadcrumb': researchBreadcrumb,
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

test('page schema uses the canonical host and safely encodes the page description', () => {
  const { PageSchema } = load('components/PageSchema.tsx');
  const canonical = 'https://testnet.zecblock.com/turnstile';
  const metadata = { alternates: { canonical }, title: 'Turnstile | ZecBlock', description: 'Before </script> after' };
  const html = render(PageSchema({ metadata }));
  assert.equal(html.match(/<\/script>/g).length, 1);
  const schema = JSON.parse(html.match(/<script [^>]+>(.+)<\/script>/)[1]);
  assert.equal(schema.url, canonical);
  assert.equal(schema.name, 'Turnstile');
  assert.equal(schema.description, metadata.description);
  assert.equal(schema.isPartOf['@id'], 'https://testnet.zecblock.com/#website');
  assert.equal(schema.publisher['@id'], 'https://zecblock.com/#organization');
  assert.equal(PageSchema({ metadata: { ...metadata, alternates: { canonical: null } } }), null);
});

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
  for (const bad of ['rss', 'topic', '../example', 'two words']) assert.throws(() => research.parseResearchArticle(bad, fixture));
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

test('empty research is noindex, unlisted and absent from the newsletter and navigation', async () => {
  const imports = pageImports([]);
  const index = load('app/research/page.tsx', imports);
  const meta = await index.generateMetadata();
  assert.equal(meta.robots.index, false);
  assert.equal(meta.robots.follow, true);
  assert.equal(meta.alternates.types, undefined);
  assert.match(render(await index.default()), /No research articles/);
  assert.ok(!sitemap.getStaticSitemapEntries('content', base, []).some(item => item.url.includes('/research')));
  for (const hasArticles of [false, true]) {
    const nav = load('lib/navigation.ts', {}, { NEXT_PUBLIC_HAS_RESEARCH: String(hasArticles) });
    const links = nav.getNavigation('mainnet').flatMap(category => category.items.map(item => item.href));
    assert.equal(links.includes('/research'), hasArticles);
    if (hasArticles) assert.equal(links[links.indexOf('/newsletter') + 1], '/research');
    const weekly = load('app/newsletter/page.tsx', {
      '@/components/PageSchema': load('components/PageSchema.tsx'),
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
    for (const [meta, path] of [[await index.generateMetadata(), '/research'], [metadata, '/research/' + slug]]) {
      assert.equal(meta.robots.index, network === 'mainnet');
      assert.equal(meta.robots.follow, true);
      assert.equal(meta.alternates.canonical, origin + path);
      assert.equal(meta.alternates.types?.['text/markdown'], network === 'mainnet' ? origin + path + '.md' : undefined);
      assert.equal(meta.openGraph.url, origin + path);
      assert.equal(meta.twitter.title, meta.title);
    }
    if (network !== 'mainnet') continue;
    assert.ok(render(await index.default()).includes(article.summary));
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
    const rss = await load('app/research/rss/route.ts', imports).GET();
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

const evergreen = fixture.replace(/^published:.*\nupdated:.*$/m, 'category: network\nreviewed: 2026-12-19\nreleaseAt: 2026-12-24');

test('research taxonomy and schema require category on evergreen, keep it optional on findings, and validate featured', () => {
  assert.ok(research.RESEARCH_CATEGORIES.length >= 5 && research.RESEARCH_CATEGORIES.length <= 7);
  assert.equal(new Set(research.RESEARCH_CATEGORIES.map(c => c.slug)).size, research.RESEARCH_CATEGORIES.length);
  for (const category of research.RESEARCH_CATEGORIES) {
    assert.ok(category.label.length > 0 && category.description.length > 0);
  }
  const guide = research.parseResearchArticle('guide', evergreen);
  assert.equal(guide.published, undefined);
  assert.equal(guide.reviewed, '2026-12-19');
  assert.equal(guide.category, 'network');
  // Dated findings keep working without category, and accept an optional valid category.
  assert.equal(article.category, undefined);
  const categorizedFinding = research.parseResearchArticle('categorized-finding', fixture.replace('tags:', 'category: mining\nfeatured: true\ntags:'));
  assert.equal(categorizedFinding.category, 'mining');
  assert.equal(categorizedFinding.featured, true);
  for (const raw of [
    evergreen.replace(/^category:.*$/m, ''),
    evergreen.replace('category: network', 'category: unknown-topic'),
    evergreen.replace('tags:', 'featured: "yes"\ntags:'),
    fixture.replace('tags:', 'category: invalid\ntags:'),
    evergreen.replace(/^reviewed:.*$/m, ''), evergreen.replace(/^releaseAt:.*$/m, ''),
    evergreen.replace('2026-12-19', '2026-02-29'), evergreen.replace('2026-12-24', '2026-12-24T00:00:00Z'),
    evergreen.replace('tags:', 'published: 2026-12-01\ntags:'),
    evergreen.replace('tags:', 'updated: 2026-12-01\ntags:'),
    fixture.replace('tags:', 'reviewed: 2026-12-01\ntags:'),
    fixture.replace('tags:', 'releaseAt: 2026-12-01\ntags:'),
    fixture.replace('tags:', 'related: [rss]\ntags:'),
    fixture.replace('tags:', 'related: [topic]\ntags:'),
  ]) assert.throws(() => research.parseResearchArticle('guide', raw));
});

test('research index, category pages, article navigation and sitemap use the fixture set and enforce the release gate', async t => {
  const path = require('node:path');
  const fixtureDir = path.join(process.cwd(), 'server/tests/fixtures/research');
  const fixtureFiles = {
    'reading-block-times.md': fs.readFileSync(path.join(fixtureDir, 'reading-block-times.md'), 'utf8'),
    'privacy-overview-fixture.md': fs.readFileSync(path.join(fixtureDir, 'privacy-overview-fixture.md'), 'utf8'),
    'privacy-memos-fixture.md': fs.readFileSync(path.join(fixtureDir, 'privacy-memos-fixture.md'), 'utf8'),
    'developers-api-fixture.md': fs.readFileSync(path.join(fixtureDir, 'developers-api-fixture.md'), 'utf8'),
    'future-quantum-fixture.md': fs.readFileSync(path.join(fixtureDir, 'future-quantum-fixture.md'), 'utf8'),
  };
  // Add 5 extra released developer articles so Developers has 7 total (> CATEGORY_PREVIEW_LIMIT = 6).
  for (let i = 1; i <= 5; i++) {
    fixtureFiles[`dev-extra-${i}.md`] = fixtureFiles['developers-api-fixture.md']
      .replace(/featured: true\n/, '')
      .replace('Placeholder: Querying the latest block via API', `Placeholder: Developer guide ${i}`)
      .replace('2026-12-19', `2026-12-1${i}`)
      .replace('2026-12-19', `2026-12-1${i}`);
  }
  const contentDir = path.join(process.cwd(), 'content/research');
  const { readdirSync, readFileSync } = fs;
  t.mock.method(fs, 'readdirSync', (file, ...args) => file === contentDir ? Object.keys(fixtureFiles) : readdirSync(file, ...args));
  t.mock.method(fs, 'readFileSync', (file, ...args) =>
    typeof file === 'string' && path.dirname(file) === contentDir ? fixtureFiles[path.basename(file)] : readFileSync(file, ...args));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T12:00:00Z') });

  const released = research.getAllResearch();
  assert.ok(!released.some(item => item.slug === 'future-quantum-fixture'));
  assert.equal(released.filter(item => item.category === 'developers').length, 6);
  // Add one more developer article via a 7-item array to verify cap = 6 on the index.
  const dev7 = research.parseResearchArticle('dev-extra-6', fixtureFiles['developers-api-fixture.md']
    .replace(/featured: true\n/, '')
    .replace('Placeholder: Querying the latest block via API', 'Placeholder: Developer guide 6')
    .replaceAll('2026-12-19', '2026-12-10'));
  const allVisible = [...released, dev7];

  for (const [network, origin] of [['mainnet', base], ['testnet', 'https://testnet.zecblock.com'], ['crosslink-testnet', 'https://crosslink.zecblock.com']]) {
    const imports = pageImports(allVisible, network);
    const topicPage = load('app/research/topic/[category]/page.tsx', imports);
    assert.deepEqual(topicPage.generateStaticParams(), [{ category: 'privacy' }, { category: 'developers' }]);
    const meta = await topicPage.generateMetadata({ params: Promise.resolve({ category: 'developers' }) });
    assert.equal(meta.robots.index, network === 'mainnet');
    assert.equal(meta.robots.follow, true);
    assert.equal(meta.alternates.canonical, `${origin}/research/topic/developers`);
    assert.equal(meta.alternates.types?.['text/markdown'], network === 'mainnet' ? `${origin}/research/topic/developers.md` : undefined);
    assert.equal(meta.openGraph.url, `${origin}/research/topic/developers`);
    assert.equal(meta.twitter.title, meta.title);
    assert.match(meta.title, /Developers & API/);
  }

  const imports = pageImports(allVisible, 'mainnet');
  const indexPage = load('app/research/page.tsx', imports);
  const topicPage = load('app/research/topic/[category]/page.tsx', imports);
  const articlePage = load('app/research/[slug]/page.tsx', imports);

  const indexHtml = render(await indexPage.default());
  assert.equal(indexHtml.match(/<h1\b/g).length, 1);
  assert.match(indexHtml, /START_HERE/);
  assert.match(indexHtml, /LATEST_FINDINGS/);
  assert.match(indexHtml, /HOW_TO_AND_EXPLAINERS/);
  // Privacy comes before Developers in canonical taxonomy order.
  assert.ok(indexHtml.indexOf('id="topic-privacy"') < indexHtml.indexOf('id="topic-developers"'));
  // Developers section is capped at 6 cards on the index, with link to /research/topic/developers.
  assert.match(indexHtml, /href="\/research\/topic\/developers"/);
  assert.match(indexHtml, /\+1 more in Developers &amp; API/);
  assert.doesNotMatch(indexHtml, /Placeholder: Developer guide 6/);
  // Unreleased quantum fixture and empty quantum category are completely absent.
  assert.doesNotMatch(indexHtml, /future-quantum-fixture|\/research\/topic\/quantum/);

  // Category page lists ALL 7 developer articles, breadcrumb back to /research, and valid JSON-LD.
  const devTopicHtml = render(await topicPage.default({ params: Promise.resolve({ category: 'developers' }) }));
  assert.equal(devTopicHtml.match(/<h1\b/g).length, 1);
  assert.match(devTopicHtml, /aria-label="Breadcrumb".*href="\/research"/);
  assert.match(devTopicHtml, /Placeholder: Developer guide 6/);
  assert.match(devTopicHtml, /href="\/research\/topic\/privacy"/);
  assert.doesNotMatch(devTopicHtml, /\/research\/topic\/quantum/);
  const topicSchema = JSON.parse(devTopicHtml.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1]);
  assert.equal(topicSchema['@type'], 'CollectionPage');
  assert.equal(topicSchema.breadcrumb.itemListElement.length, 2);
  assert.equal(topicSchema.hasPart.length, 7);

  // Unknown category or category with only unreleased articles returns 404.
  for (const badCategory of ['quantum', 'not-a-category']) {
    for (const fn of [topicPage.default, topicPage.generateMetadata]) {
      await assert.rejects(fn({ params: Promise.resolve({ category: badCategory }) }), /NEXT_HTTP_ERROR_FALLBACK;404/);
    }
  }

  // Article page shows category breadcrumb, 3-level JSON-LD BreadcrumbList, prev/next and More in <category>.
  const devHtml = render(await articlePage.default({ params: Promise.resolve({ slug: 'dev-extra-5' }) }));
  assert.match(devHtml, /aria-label="Breadcrumb".*href="\/research".*href="\/research\/topic\/developers"/);
  assert.match(devHtml, /Previous in Developers &amp; API.*href="\/research\/developers-api-fixture"/);
  assert.match(devHtml, /Next in Developers &amp; API.*href="\/research\/dev-extra-4"/);
  assert.match(devHtml, /More in Developers &amp; API.*href="\/research\/topic\/developers"/);
  const articleSchema = JSON.parse(devHtml.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1]);
  assert.equal(articleSchema.mainEntityOfPage.breadcrumb.itemListElement.length, 3);
  assert.equal(articleSchema.mainEntityOfPage.breadcrumb.itemListElement[1].item, `${base}/research/topic/developers`);

  // Sitemap includes active category pages and excludes unreleased/empty categories.
  const sitemapEntries = sitemap.getStaticSitemapEntries('content', base, [], allVisible);
  const urls = sitemapEntries.map(entry => entry.url);
  assert.ok(urls.includes(`${base}/research/topic/privacy`));
  assert.ok(urls.includes(`${base}/research/topic/developers`));
  assert.ok(!urls.includes(`${base}/research/topic/quantum`));
  assert.ok(!urls.includes(`${base}/research/future-quantum-fixture`));
});

test('one UTC rollover releases HTML, topic pages, related links, sitemap, RSS and all Markdown surfaces in a warm process', async t => {
  const path = require('node:path');
  const jiti = require('jiti').createJiti(__filename, { alias: { '@': process.cwd() }, fsCache: false });
  const docs = jiti('../../lib/llms/docs.ts');
  const { describePage } = require('../../lib/ask/pages');
  const dir = path.join(process.cwd(), 'content/research');
  const files = {
    'finding.md': fixture.replace('tags:', 'related: [guide]\ntags:'),
    'guide.md': evergreen.replace('tags:', 'related: [finding, later]\ntags:'),
    'later.md': evergreen.replace('2026-12-24', '2026-12-25').replace('category: network', 'category: quantum'),
  };
  const { readdirSync, readFileSync } = fs;
  t.mock.method(fs, 'readdirSync', (file, ...args) => file === dir ? Object.keys(files) : readdirSync(file, ...args));
  t.mock.method(fs, 'readFileSync', (file, ...args) =>
    typeof file === 'string' && path.dirname(file) === dir ? files[path.basename(file)] : readFileSync(file, ...args));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T23:59:59.999Z') });
  const imports = {
    ...pageImports([]), '@/lib/research': research, '@/lib/llms/docs': docs, '@/lib/llms/paths': paths,
    '@/lib/llms/governance': jiti('../../lib/llms/governance.ts'), '@/lib/governance': jiti('../../lib/governance.ts'),
  };
  const index = load('app/research/page.tsx', imports);
  const topic = load('app/research/topic/[category]/page.tsx', imports);
  const page = load('app/research/[slug]/page.tsx', imports);
  const feed = load('app/research/rss/route.ts', imports);
  const md = load('app/llms-md/[...path]/route.ts', imports);
  const props = slug => ({ params: Promise.resolve({ slug }) });
  const topicProps = category => ({ params: Promise.resolve({ category }) });
  const mirror = (...segments) => md.GET(null, { params: Promise.resolve({ path: segments }) });
  const outputs = async () => [
    render(await index.default()), render(await page.default(props('finding'))), await (await feed.GET()).text(),
    sitemap.serializeUrlSet(sitemap.getStaticSitemapEntries('content', base, [], research.getAllResearch())),
    docs.renderLlmsTxt(), docs.renderLlmsFull(), docs.findLlmsDoc('/research.md').markdown,
    docs.findLlmsDoc('/research/finding.md').markdown,
  ];
  assert.deepEqual(page.generateStaticParams(), [{ slug: 'finding' }]);
  assert.deepEqual(topic.generateStaticParams(), []);
  assert.equal(research.isReleasedResearchPath('/research/finding'), true);
  assert.equal(research.isReleasedResearchPath('/research/guide'), false);
  assert.equal(research.isReleasedResearchPath('/research/topic/network'), false);
  assert.deepEqual(research.getAllResearch()[0].related, []);
  for (const output of await outputs()) {
    assert.doesNotMatch(output, /\/research\/(guide|later)/);
    assert.doesNotMatch(output, /\/research\/topic\/(network|quantum)/);
  }
  assert.equal((await mirror('research', 'guide')).status, 404);
  assert.equal((await mirror('research', 'topic', 'network')).status, 404);
  assert.equal(describePage('/research/guide').id, 'explorer');
  assert.equal(describePage('/research/topic/network').id, 'research');
  assert.equal(describePage('/research/topic/unknown').id, 'explorer');
  for (const fn of [page.default, page.generateMetadata]) {
    await assert.rejects(fn(props('guide')), /NEXT_HTTP_ERROR_FALLBACK;404/);
  }
  for (const fn of [topic.default, topic.generateMetadata]) {
    await assert.rejects(fn(topicProps('network')), /NEXT_HTTP_ERROR_FALLBACK;404/);
  }
  t.mock.timers.tick(1);
  assert.equal(research.isReleasedResearchPath('/research/guide'), true);
  assert.equal(research.isReleasedResearchPath('/research/topic/network'), true);
  assert.equal(research.isReleasedResearchPath('/research/later'), false);
  assert.equal(research.isReleasedResearchPath('/research/topic/quantum'), false);
  assert.equal(research.isReleasedResearchPath('/research/unknown'), false);
  const released = await outputs();
  for (const output of released) {
    assert.match(output, /\/research\/guide/);
    assert.doesNotMatch(output, /\/research\/later/);
    assert.doesNotMatch(output, /\/research\/topic\/quantum/);
  }
  const [html, finding, rss, xml] = released;
  assert.equal(html.match(/<h1\b/g).length, 1);
  assert.match(html, /LATEST_FINDINGS.*HOW_TO_AND_EXPLAINERS.*Network, fees &amp; supply/);
  // Evergreen articles show no visible date; the reviewed date stays in metadata.
  assert.doesNotMatch(html, /Last reviewed/);
  assert.match(finding, /Related articles/);
  assert.equal(rss.match(/<pubDate>/g).length, 1);
  assert.match(xml, /research\/guide<\/loc>\s*<lastmod>2026-12-24/);
  assert.match(xml, /research\/topic\/network<\/loc>\s*<lastmod>2026-12-24/);
  const topicHtml = render(await topic.default(topicProps('network')));
  assert.match(topicHtml, /Network, fees &amp; supply/);
  assert.match(topicHtml, /href="\/research\/guide"/);
  assert.doesNotMatch(topicHtml, /\/research\/later/);
  const guide = render(await page.default(props('guide')));
  assert.equal(describePage('/research/guide', 'guide').id, 'research');
  assert.doesNotMatch(guide, /Last reviewed/);
  assert.match(guide, /"dateModified":"2026-12-19/);
  assert.match(guide, /href="\/research\/topic\/network"/);
  assert.doesNotMatch(guide, /datePublished|Published |2026-12-24|\/research\/later/);
  assert.match(guide, /href="\/research\/finding"/);
  const schema = JSON.parse(guide.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1]);
  assert.equal(schema['@type'], 'TechArticle');
  assert.equal(schema.dateModified, '2026-12-19T00:00:00.000Z');
  const response = await mirror('research', 'guide');
  assert.equal(response.status, 200);
  const markdown = await response.text();
  assert.match(markdown, /Last reviewed 2026-12-19/);
  assert.doesNotMatch(markdown, /Published |undefined|\/research\/later/);
  const topicMirror = await mirror('research', 'topic', 'network');
  assert.equal(topicMirror.status, 200);
  assert.match(await topicMirror.text(), /# Network, fees & supply/);
  assert.equal((await mirror('research', 'topic', 'quantum')).status, 404);
  delete files['later.md'];
  assert.throws(() => research.getAllResearch(), /Unknown related article later in guide/);
});

test('evergreen sitemap dates follow the later of first release and editorial review', () => {
  const guide = research.parseResearchArticle('guide', evergreen);
  for (const [reviewed, expected] of [['2026-12-19', '2026-12-24'], ['2026-12-26', '2026-12-26']]) {
    const entries = sitemap.getStaticSitemapEntries('content', base, [], [{ ...guide, reviewed }]);
    for (const path of ['/research', '/research/topic/network', '/research/guide']) {
      assert.equal(entries.find(entry => entry.url === base + path).lastModified.toISOString().slice(0, 10), expected);
    }
  }
});

test('newsletter archive uses the live privacy URL and retires the discontinued demo link', () => {
  for (const file of fs.readdirSync('content/newsletter').filter(name => name.endsWith('.md'))) {
    const markdown = fs.readFileSync('content/newsletter/' + file, 'utf8');
    for (const [, href] of inline.inlineMarkdown(markdown).matchAll(/<a href="([^"]+)"/g)) {
      const url = new URL(href, base);
      if (url.origin !== base) continue;
      assert.notEqual(url.pathname, '/privacy-stats', file);
      assert.notEqual(url.pathname, '/try-post-quantum', file);
    }
  }
});
