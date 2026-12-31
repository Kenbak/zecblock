'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, imports = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.resolve(file), 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', 'require', code)(m, m.exports, name => imports[name] ?? require(name));
  return m.exports;
}

const summary = load('lib/pool-summary.ts');
const { parsePoolSummary, describePoolSummary, roughAmount } = summary;

// /v1/shielded-pools/overview, 2026-12-29 08:22 UTC (trimmed).
const body = {
  data: {
    current: {
      sprout: 1222421094946, sapling: 24013602667223, orchard: 22916196873446, ironwood: 443486986262846,
      shielded: 491639206898461, chainSupply: 1712185275824784, updatedAt: '2026-12-29T08:22:07.981Z',
    },
    deltas: { shielded: { '24h': -26400215284, '7d': 427824492338, '30d': 4686593682813 } },
  },
  meta: { indexedHeight: 3727173 },
};

test('rough amounts read naturally', () => {
  const zec = n => BigInt(Math.round(n * 1e8));
  assert.equal(roughAmount(zec(4916392.07)), '4.92 million');
  assert.equal(roughAmount(zec(2_000_000)), '2 million');
  assert.equal(roughAmount(zec(240136.03)), '240,000');
  assert.equal(roughAmount(zec(46865.94)), '47,000');
  assert.equal(roughAmount(zec(1234.5)), '1,200');
  assert.equal(roughAmount(zec(37.4)), '37');
  assert.equal(roughAmount(-zec(46865.94)), '47,000');
});

test('the live sentence matches the overview data', () => {
  const text = describePoolSummary(parsePoolSummary(body), 'ZEC');
  assert.equal(text.lead, 'Right now about 4.92 million ZEC, roughly 29% of the supply, is held in Zcash’s shielded pools.');
  assert.equal(text.split, 'Most of it, about 4.43 million, is in Ironwood. Sapling holds about 240,000, Orchard about 229,000 and Sprout about 12,000.');
  assert.equal(text.change, 'That is about 47,000 more than a month ago.');
  assert.equal(text.stamp, 'Last updated December 29, 2026 at 08:22 UTC, block 3,727,173.');
});

test('falling totals, no majority pool and decimal strings', () => {
  const s = JSON.parse(JSON.stringify(body));
  Object.assign(s.data.current, { ironwood: '100000000000000', sapling: '90000000000000', orchard: '80000000000000', sprout: '0', shielded: '270000000000000' });
  s.data.deltas.shielded['30d'] = '-500000000000';
  const text = describePoolSummary(parsePoolSummary(s), 'TAZ');
  assert.match(text.lead, /about 2\.7 million TAZ/);
  assert.equal(text.split, 'Ironwood holds the most, about 1 million. Sapling holds about 900,000 and Orchard about 800,000.');
  assert.equal(text.change, 'That is about 5,000 less than a month ago.');
});

test('missing or partial data gives no sentence rather than a wrong one', () => {
  assert.equal(parsePoolSummary(null), null);
  assert.equal(parsePoolSummary({ data: {} }), null);
  const s = JSON.parse(JSON.stringify(body));
  delete s.data.current.orchard;
  assert.equal(parsePoolSummary(s), null);
  const noDelta = JSON.parse(JSON.stringify(body));
  delete noDelta.data.deltas;
  delete noDelta.meta;
  const text = describePoolSummary(parsePoolSummary(noDelta), 'ZEC');
  assert.equal(text.change, null);
  assert.equal(text.stamp, 'Last updated December 29, 2026 at 08:22 UTC.');
});

const pause = load('lib/sapling-pause.ts', {
  './block-speed': load('lib/block-speed.ts', { '@/lib/network-upgrades': {} }),
});
const now = Date.parse('2030-03-01T23:59:35Z');
const info = (blocks, height, source = 'configured') => ({
  data: { blocks, shieldedPoolFreezes: { sapling: { height, source } } },
});
const describe = body => pause.describeSaplingPause(body, now, 'ZEC');

test('blockchain info without a Sapling freeze adds no notice', () => {
  assert.equal(describe({ data: { chain: 'main', blocks: 12345, estimatedheight: 12345, upgrades: {} } }), null);
  assert.equal(describe({ data: { blocks: 12345, shieldedPoolFreezes: { orchard: { height: 12346 } } } }), null);
  for (const invalid of [undefined, null, 0, -1, 1.5, '12345', NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.equal(describe(info(12345, invalid)), null);
    assert.equal(describe(info(invalid, 12345)), null);
  }
  assert.equal(describe(null), null);
});

test('the estimate uses 25 seconds per remaining block and the UTC day through the last active block', () => {
  assert.deepEqual(describe(info(10000, 13457)), {
    height: 13457, lead: 'Sapling pauses at block',
    detail: ', around March 3, 2030. After that, ZEC in Sapling cannot move until a later upgrade.',
  });
  assert.match(describe(info(13456, 13457, 'builtin')).detail, /^, around March 2, 2030\./);
});

test('the first paused block and later tips show the pause without an estimate', () => {
  for (const tip of [13457, 13458]) {
    assert.deepEqual(describe(info(tip, 13457)), {
      height: 13457, lead: 'Sapling has been paused since block',
      detail: '. ZEC in Sapling cannot move until a later upgrade.',
    });
  }
});

test('/pools renders the summary and linked pause independently in server HTML', async () => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const responses = new Map();
  const server = load('lib/pool-summary-server.ts', {
    'server-only': {},
    '@/lib/api-config': { getApiUrl: () => '' },
    '@/lib/config': { CURRENCY: 'ZEC' },
    '@/lib/pool-summary': summary,
    '@/lib/sapling-pause': pause,
    '@/lib/server-fetch': {
      getServerRenderFetchTimeoutMs: () => 1000,
      fetchWithDeadline: async url => {
        if (!responses.has(url)) throw new Error('Request timed out');
        return responses.get(url);
      },
    },
  });
  const { default: page } = load('app/pools/page.tsx', {
    './PoolsClient': { PoolsClient: ({ liveSummary }) => liveSummary },
    '@/lib/pool-summary-server': server,
  });
  const render = async () => renderToStaticMarkup(await page());
  const endpoint = '/v1/network/blockchain-info';
  responses.set(endpoint, Response.json(info(13457, 13457)));
  assert.match(await render(), /Sapling has been paused since block <a [^>]*href="\/block\/13457"[^>]*>13,457<\/a>\. ZEC in Sapling/);
  responses.clear();
  assert.equal(await render(), '');
  for (const failure of [undefined, new Response('', { status: 503 }), new Response('{')]) {
    if (failure) responses.set(endpoint, failure);
    responses.set('/v1/shielded-pools/overview', Response.json(body));
    const html = await render();
    assert.match(html, /pools-live-summary/);
    assert.doesNotMatch(html, /paused|pauses|\/block\//);
  }
});
