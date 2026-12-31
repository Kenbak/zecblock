'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function load(file, imports = {}) {
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(module, module.exports, name => {
    if (name in imports) return imports[name];
    throw new Error(`Unexpected import ${name} in ${file}`);
  });
  return module.exports;
}

const navigation = load('lib/navigation.ts');
// The catalogue's data helpers are not used by search; only its chart list is.
const catalog = load('lib/chart-catalog.ts', {
  './network-overview': { blockIntervals: () => [] },
  './mining-metrics': { MINING_METRICS_POINTS: 500, MINING_METRICS_WINDOW: 100 },
  './pool-registry.json': require('../../lib/pool-registry.json'),
});
const { searchSite, bestSiteMatch, SITE_SECTIONS } = load('lib/site-search.ts', {
  './navigation': navigation,
  './chart-catalog': catalog,
});
const top = (query, network = 'mainnet') => searchSite(query, network)[0]?.href;
const hrefs = (query, network = 'mainnet', limit = 5) => searchSite(query, network, limit).map(match => match.href);

test('everyday words find the page that owns the topic', () => {
  for (const [query, href] of [
    ['mining', '/mining'], ['Mining', '/mining'], ['blocks', '/blocks'], ['mempool', '/mempool'],
    ['shielded pool', '/pools'], ['shielded pools', '/pools'], ['pool stats', '/pools'], ['shielded pool stats', '/pools'],
    ['mert shielded pool stats', '/pools'], ['how much zec is shielded', '/pools'],
    ['turnstile', '/turnstile'], ['deshield', '/turnstile'], ['ironwood', '/ironwood'], ['privacy score', '/privacy'],
    ['nodes', '/network/nodes'], ['block time', '/network/block-speed'], ['block speed', '/network/block-speed'],
    ['reorg', '/reorgs'], ['forks', '/reorgs'], ['governance', '/governance'], ['vote', '/governance'], ['calendar', '/calendar'],
    ['price', '/valuation'], ['mvrv', '/charts/mvrv'], ['market cap', '/valuation'], ['charts', '/charts'], ['swap', '/crosschain'], ['whales', '/rich-list'],
    ['api', '/docs'], ['tools', '/tools'], ['decode', '/tools/decode'], ['broadcast', '/tools/broadcast'], ['memo', '/decrypt'],
    ['zatoshi', '/tools/unit-converter'], ['private explorer', 'https://private.zecblock.com'], ['newsletter', '/newsletter'],
    ['tx', '/txs'], ['transactions', '/txs'],
  ]) assert.equal(top(query), href, query);
});

test('topics without a page of their own find the section that shows them', () => {
  for (const [query, href] of [
    ['halving', '/network#issuance'], ['supply', '/network#issuance'], ['hashrate', '/mining#metrics'], ['hash rate', '/mining#metrics'],
    ['fee', '/network#network-fees'], ['fees', '/network#network-fees'], ['orphan rate', '/mining/orphans'],
    ['mining pools', '/mining#ranking'], ['shielded transactions', '/txs?type=shielded'], ['mcp', '/docs/mcp'],
    ['shielded rate', '/txs?view=activity'], ['shielded share', '/txs?view=activity'], ['daily transactions', '/txs?view=activity'],
  ]) assert.equal(top(query), href, query);
  // The page about orphans is offered next to the per-pool rate.
  assert.ok(hrefs('orphan').includes('/reorgs'));
  assert.ok(hrefs('orphan').includes('/mining/orphans'));
});

test('every search destination is a real page and a real section', () => {
  const sources = {
    '/network#issuance': 'components/network/MiningIssuance.tsx',
    '/network#network-fees': 'app/network/NetworkClient.tsx',
    '/mining#ranking': 'app/mining/MiningPageClient.tsx',
    '/mining#metrics': 'app/mining/MiningPageClient.tsx',
    '/mining#distribution': 'components/mining/MiningSummaries.tsx',
    '/mining#orphans': 'components/mining/MiningSummaries.tsx',
    '/pools#flows': 'app/pools/PoolsClient.tsx',
  };
  for (const section of SITE_SECTIONS) {
    const url = new URL(section.href, 'https://example.test');
    assert.ok(fs.existsSync(`app${url.pathname}/page.tsx`), section.href);
    if (url.hash) {
      assert.ok(sources[section.href], `no source listed for ${section.href}`);
      assert.ok(fs.readFileSync(sources[section.href], 'utf8').includes(`id="${url.hash.slice(1)}"`), section.href);
    }
    // A section is listed under a page the menus know by that name.
    const labels = navigation.getNavigation('mainnet', 'footer').flatMap(category => category.items.map(item => item.label));
    assert.ok(labels.includes(section.page), `${section.href}: ${section.page}`);
  }
  // Every catalogued chart is found by its own title, and opens its chart page.
  assert.ok(fs.existsSync('app/charts/[slug]/page.tsx'));
  assert.ok(catalog.CHART_CATALOG.length > 20);
  for (const chart of catalog.CHART_CATALOG) assert.ok(hrefs(chart.title, 'mainnet', 3).includes(`/charts/${chart.id}`), chart.title);
});

test('results respect the network and never offer a page it does not have', () => {
  for (const network of ['mainnet', 'testnet', 'crosslink']) {
    const allowed = new Set(navigation.getNavigation(network, 'footer').flatMap(category => category.items.map(item => item.href)));
    for (const query of ['swap', 'mining', 'shielded', 'governance', 'validators', 'chart', 'private', 'hashrate', 'block', 'fee']) {
      for (const match of searchSite(query, network, 50)) {
        if (match.kind === 'Page') assert.ok(allowed.has(match.href), `${network}: ${query} -> ${match.href}`);
        if (match.kind === 'Chart') assert.equal(network, 'mainnet');
        if (match.kind === 'Section') assert.ok(SITE_SECTIONS.find(section => section.href === match.href).networks.includes(network));
      }
    }
  }
  assert.equal(top('swap', 'testnet'), undefined);
  assert.equal(top('validators', 'crosslink'), '/validators');
  assert.equal(top('validators', 'mainnet'), undefined);
  assert.equal(top('private explorer', 'testnet'), undefined);
});

test('the shielded rate chart has one home, on the Transactions daily activity tab', () => {
  const home = '/txs?view=activity';
  // Every pointer to the chart agrees: the stats bar, the chart library, the share card and search.
  assert.match(fs.readFileSync('components/StatsBar.tsx', 'utf8'), /href="\/txs\?type=shielded&view=activity" label="Shielded TXs · 30d"/);
  for (const id of ['privacy-adoption', 'daily-activity']) assert.equal(catalog.CHART_CATALOG.find(chart => chart.id === id).href, home, id);
  assert.match(fs.readFileSync('lib/fact-cards.ts', 'utf8'), /id: 'shielded-transactions'[^\n]*href: '\/txs\?view=activity'/);
  assert.equal(top('shielded rate'), home);
  // The page opens that tab from the address, and Privacy Score links to it instead of drawing a copy.
  assert.match(fs.readFileSync('app/txs/render.tsx', 'utf8'), /query\.view\) === 'activity'/);
  assert.match(fs.readFileSync('app/txs/TxsClient.tsx', 'utf8'), /id: 'activity', label: 'Daily Activity'/);
  assert.match(fs.readFileSync('components/privacy/PrivacyTrendsSection.tsx', 'utf8'), /href="\/txs\?view=activity"/);
});

test('ranking prefers the exact name, then pages over sections over charts', () => {
  const mining = searchSite('mining', 'mainnet', 10);
  assert.equal(mining[0].href, '/mining');
  assert.ok(mining[0].score > mining[1].score);
  const pool = searchSite('pool', 'mainnet', 10);
  // "pool" means the shielded pools first; mining pool pages follow, ahead of sections and charts.
  assert.deepEqual(pool.slice(0, 2).map(match => match.href), ['/pools', '/mining/concentration']);
  assert.equal(pool.find(match => match.kind !== 'Page').kind, 'Section');
  // A two-word query needs both words; a longer one tolerates a stray word.
  assert.equal(top('shielded banana'), undefined);
  assert.equal(top('zzzz'), undefined);
  assert.deepEqual(searchSite('m', 'mainnet'), []);
  assert.ok(searchSite('shielded', 'mainnet', 3).length === 3);
});

test('Enter opens a page only when the words are the page’s own', () => {
  for (const query of ['mining', 'shielded pools', 'shielded pool stats', 'halving', 'fee', 'hashrate', 'api docs', 'private explorer', 'shield'])
    assert.ok(bestSiteMatch(query, 'mainnet'), query);
  // Short or loose matches are suggestions only, so a name or label lookup still runs.
  for (const query of ['mi', 'min', 'alice', 'binance', 'zz'])
    assert.equal(bestSiteMatch(query, 'mainnet'), null, query);
  assert.equal(bestSiteMatch('mining', 'mainnet').href, '/mining');
  assert.equal(bestSiteMatch('private explorer', 'mainnet').external, true);
});

const address = 't1XQZdZMnzXBcL8yx2PR27dSNrqctgwLgux';
const { parseSearchInput, isHexPrefixed } = load('lib/search-input.ts', {
  './zcash': load('lib/zcash.ts'),
  './config': {
    MAINNET_URL: 'https://zecblock.com',
    TESTNET_URL: 'https://testnet.zecblock.com',
    CROSSLINK_URL: 'https://crosslink.zecblock.com',
  },
});
const parse = (query, network = 'mainnet') => parseSearchInput(query, network);

test('pasted heights use complete groups and a consistent separator', () => {
  for (const query of ['3,727,000', '#3727000', '#  3 727 000', '3.727.000', '3\u00a0727\u00a0000', '3\u202f727\u202f000'])
    assert.deepEqual(parse(query), { value: '3727000' }, query);
  for (const query of ['1,2,3', '37,27000', '3727,000', '3,727 000', '1.500', '#1.500', '#abc', '#1,23'])
    assert.deepEqual(parse(query), { value: query }, query);
  assert.deepEqual(parse(' 12,345 '), { value: '12345' });
});

test('0x transaction hashes and addresses open all-date swaps on mainnet only', () => {
  const hash = '0x54526a161fbe8b60ba733b2a0009fd6c80311501a0507d371661e3b89aa66b09';
  const account = '0x01E0d385882D78De39e8A1a5bc0e97A852624561';
  const short = '0x56e8c713a7226d034169bbbdde0cea07cb1e7aeb94ab16e455e1d358f268bf4';
  for (const id of [hash, account, short]) {
    for (const value of [id.toLowerCase(), id.toUpperCase(), id.slice(0, 10).toUpperCase() + id.slice(10)]) {
      assert.deepEqual(parse(' ' + value + ' '), { value, href: `/crosschain?period=all&search=${value}#swaps` });
      for (const network of ['testnet', 'crosslink']) {
        assert.deepEqual(parse(value, network), { value });
        assert.ok(isHexPrefixed(parse(value, network).value));
      }
    }
  }
});

test('incomplete and malformed 0x inputs have no destination', () => {
  for (const value of ['0x', '0x10', '0X' + '1'.repeat(39), '0x' + '0'.repeat(39) + 'g', '0x' + 'a'.repeat(65)]) {
    assert.deepEqual(parse(value), { value });
    assert.ok(isHexPrefixed(value));
  }
});

test('Zcash URIs pass only a recognized address to search', () => {
  for (const query of ['zcash:' + address, 'ZCash:' + address + '?amount=1&memo=demo', 'ZCASH:?memo=demo&address=' + address + '&amount=2'])
    assert.deepEqual(parse(query), { value: address });
  assert.deepEqual(parse('zcash:?message=Coffee?&address=' + address), { value: address });
  // QR codes carry Bech32 addresses in capitals.
  for (const upper of ['U1ABC234', 'ZS1ABC234', 'TEX1ABC234', 'TU1ABC234'])
    assert.deepEqual(parse('ZCASH:' + upper + '?amount=1'), { value: upper.toLowerCase() });
  for (const query of ['zcash', 'zcash:unknown?amount=1', 'zcash:?address=wrong', 'zcash:?amount=2'])
    assert.deepEqual(parse(query), { value: query });
});

test('explorer links retain the path, query and fragment on the intended network', () => {
  for (const [query, network, href] of [
    ['https://zecblock.com/block/3727000', 'mainnet', '/block/3727000'],
    ['HTTP://WWW.ZECBLOCK.COM/txs?only=one&confirmations=4#list', 'mainnet', '/txs?only=one&confirmations=4#list'],
    ['cipherscan.app', 'mainnet', '/'],
    ['www.cipherscan.app/mining', 'testnet', 'https://zecblock.com/mining'],
    ['http://testnet.zecblock.com/blocks?q=1#tip', 'mainnet', 'https://testnet.zecblock.com/blocks?q=1#tip'],
    ['testnet.zecblock.com/network', 'testnet', '/network'],
    ['crosslink.zecblock.com/finalizers', 'mainnet', 'https://crosslink.zecblock.com/finalizers'],
    ['https://crosslink.zecblock.com/finalizers', 'crosslink', '/finalizers'],
    ['crosslink.cipherscan.app/finalizers', 'mainnet', 'https://crosslink.zecblock.com/finalizers'],
  ]) assert.equal(parse(query, network).href, href, query);
});

test('links to other sites are not followed and stay plain text', () => {
  for (const query of [
    'https://zecblock.com.evil.test', 'evil.test/zecblock.com', 'https://user@zecblock.com',
    'zecblock.com@evil.test', 'https://zecblock.com:8443/block/1', 'api.zecblock.com/blocks',
    'api.testnet.zecblock.com', 'https://zecblock.com//other.test', 'zecblock.com/..//other.test',
    'https://zecblock.com/\\other.test', 'javascript:alert(1)', 'ftp://zecblock.com/mining',
    // Labels can look like a domain.
    'Gate.io', 'gate.io', 'Crypto.com deposit',
  ]) assert.deepEqual(parse(query), { value: query }, query);
});

test('ordinary ids, addresses, labels, names and page words keep their spelling', () => {
  for (const query of [
    '3727000', '0000' + 'a'.repeat(60), 'B'.repeat(64), 'abc12345', 'abcdef12..abcd', '123456…abcd',
    address, 't3example', 'tmExample', 'zs123', 'ztestsapling123', 'u1abc', 'utest1abc', 'tex1abc',
    'textest1abc', 'tu1abc', 'zfinv1' + 'a'.repeat(128), 'alice', 'Binance', 'shielded pools', 'fee',
  ]) {
    assert.deepEqual(parse(' ' + query + ' '), { value: query }, query);
    assert.ok(!isHexPrefixed(query), query);
  }
});

test('the search box parses both suggestions and submissions', () => {
  const source = fs.readFileSync('components/SearchBar.tsx', 'utf8');
  assert.match(source, /isHexPrefixed\(value\)/);
  assert.match(source, /if \(isHexPrefixed\(trimmedQuery\)\) \{\s+setIdSearch\(\{ status: 'message', message: NO_MATCH \}\);\s+return;/);
  assert.match(source.slice(source.indexOf('// Suggest pages'), source.indexOf('const nameOption')), /parseSearchInput\(query, NETWORK\)/);
  assert.match(source.slice(source.indexOf('const handleSearch'), source.indexOf('const renderSuggestions')),
    /parseSearchInput\(query, NETWORK\);\s+if \(href\) \{[\s\S]+?navigate\(href\)[\s\S]+?const trimmedQuery = value\b/);
});

test('the search box loads the index on demand and offers pages before the name fallback', () => {
  const source = fs.readFileSync('components/SearchBar.tsx', 'utf8');
  // Keeps the chart list out of the first page load.
  assert.match(source, /import\('@\/lib\/site-search'\)/);
  // A type-only import is erased at build time; a value import would bundle the index.
  assert.doesNotMatch(source, /^import (?!type )[^;]*from '@\/lib\/site-search'/m);
  const resolve = source.slice(source.indexOf('const resolveWords'), source.indexOf('const resolveShortHex'));
  const order = ['exactLabel', 'bestSiteMatch(', 'findAddressByLabel(', 'isValidName(', 'searchSite('].map(step => resolve.indexOf(step));
  assert.ok(order.every(position => position > 0), 'every lookup step is present');
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'a named page is opened before the loose label match and the name lookup');
  // A short hex word such as "fee" reaches the page index instead of the id message.
  assert.match(source, /resolveShortHex\(trimmedQuery\)/);
});
