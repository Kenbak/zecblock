const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function load(file, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, URL, require: name => dependencies[name] ?? require(name) });
  return exports;
}
const { BlockPageSkeleton } = load('app/block/[height]/components/BlockPageSkeleton.tsx', {
  'next/link': { default: ({ children, prefetch, ...props }) => React.createElement('a', { ...props, 'data-prefetch': String(prefetch) }, children) },
  '@/components/ui/EmptyState': { SkeletonTable: () => null },
  '@/components/ui/Skeleton': { Skeleton: () => null },
  '@/components/ui/Card': Object.fromEntries(['Card', 'CardHeader', 'CardBody'].map(name => [name, ({ children }) => React.createElement('div', null, children)])),
  '@/components/ui/Badge': { Badge: ({ children }) => React.createElement('span', null, children) },
  '@/lib/utils': { formatRelativeTime: () => '2 minutes ago' },
  '@/lib/format-numbers': { formatBytesCompact: value => `${value} B` },
});

async function render(block) {
  const page = load('app/block/[height]/page.tsx', {
    '@/lib/api-client': {}, 'next/navigation': {},
    '@/lib/seo': { getBlockResolution: async () => ({ state: 'found', block }), getBaseUrl: () => 'https://zecblock.com',
      normalizeBlockIdentifier: value => value, BLOCK_HASH_PATTERN: /^[a-fA-F0-9]{64}$/ },
    '@/lib/server-fetch': {}, '@/lib/isr-fallback': {}, '@/lib/network-upgrades-server': {}, '@/lib/network-upgrades': {}, './FutureBlockView': {},
    './BlockPageClient': { default: props => React.createElement(BlockPageSkeleton, props) },
  });
  return renderToStaticMarkup(await page.default({ params: Promise.resolve({ height: block.hash }) }));
}
const orphan = { height: 100, hash: 'b'.repeat(64), isOrphaned: true, timestamp: 1792140000, transaction_count: 2, size: 1024 };

test('orphan server HTML includes the verified canonical replacement link and retains the orphan identifier', async () => {
  const html = await render({ ...orphan, canonicalBlock: { hash: 'a'.repeat(64) } });
  assert.equal((html.match(/<h1(?:\s|>)/g) || []).length, 1);
  assert.match(html, /Orphaned Zcash Block/);
  assert.ok(html.includes(orphan.hash));
  assert.match(html, /Canonical replacement at this height/);
  assert.match(html, /href="\/block\/100"[^>]*data-prefetch="false"/);
  assert.match(html, /Zcash block #100/);
});

test('server HTML never invents replacement discovery from an absent, malformed or identical hash', async () => {
  for (const canonicalBlock of [null, {}, { hash: null }, { hash: '' }, { hash: 'bad' }, { hash: orphan.hash }, { hash: orphan.hash.toUpperCase() }]) {
    const html = await render({ ...orphan, canonicalBlock });
    assert.doesNotMatch(html, /Canonical replacement at this height|href="\/block\/100"/);
  }
  const canonical = await render({ ...orphan, isOrphaned: false, canonicalBlock: { hash: 'a'.repeat(64) } });
  assert.doesNotMatch(canonical, /Canonical replacement at this height|href="\/block\/100"/);
});

test('reorg archive links only to persistent mainnet hashes, keeping the live viewer on failures', async () => {
  const hash = 'a'.repeat(64);
  const rows = [null, { hash: 'invalid', height: 1 }, { hash, height: -1 }, { hash: hash.toUpperCase(), height: 123 },
    { hash, height: 123 }, ...Array.from({ length: 21 }, (_, i) => ({ height: i, hash: String(i).padStart(64, '0') }))];
  let requests = 0;
  async function archive(network, fail = false) {
    const route = load('app/reorgs/page.tsx', {
      'next/link': { default: ({ children, href }) => React.createElement('a', { href }, children) },
      '@/lib/api-config': { NETWORK: network, getApiUrl: () => 'https://api.zecblock.com' },
      '@/lib/server-fetch': { fetchApiDataWithDeadline: async url => {
        requests++;
        if (fail) throw new Error('timeout');
        return { orphanedBlocks: url === 'https://api.zecblock.com/v1/uncles?limit=20&offset=0' ? rows : [] };
      } },
      './ReorgsClient': { default: ({ children }) => React.createElement('main', null, children) },
    });
    return renderToStaticMarkup(await route.default());
  }
  assert.equal(await archive('testnet'), '<main></main>');
  assert.equal(await archive('crosslink-testnet'), '<main></main>');
  assert.equal(requests, 0);
  assert.equal(await archive('mainnet', true), '<main></main>');
  const html = await archive('mainnet');
  assert.equal(html.split('/block/' + hash).length, 2);
  assert.equal((html.match(/href="\/block\/[0-9a-f]{64}"/g) || []).length, 20);
  assert.doesNotMatch(html, /invalid|#-1/);
});
