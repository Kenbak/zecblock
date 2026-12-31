const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { validate, schemas } = require('../validation');

async function withServer(app, run) {
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try { return await run(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise((r) => server.close(r)); }
}

test('schema defaults and coercion reach the handler under Express 5', async () => {
  const app = express();
  app.get('/q', validate('privacyBatchRisks'), (req, res) => res.json(req.query));
  await withServer(app, async (base) => {
    assert.deepEqual(await (await fetch(`${base}/q`)).json(),
      { limit: 20, minScore: 35, period: '30d', riskLevel: 'ALL', sort: 'score' });
    const given = await (await fetch(`${base}/q?limit=5&minScore=0&afterScore=0&other=x`)).json();
    assert.deepEqual([given.limit, given.minScore, given.afterScore, given.other], [5, 0, 0, 'x']);
    assert.equal((await fetch(`${base}/q?limit=999`)).status, 400);
  });
});

test('every query schema without required fields yields usable defaults', () => {
  for (const [name, schema] of Object.entries(schemas)) {
    if (!schema.query || name === 'recommendedAmounts') continue;
    const parsed = schema.query.safeParse({});
    assert.equal(parsed.success, true, name);
    if ('limit' in parsed.data) assert.equal(Number.isInteger(parsed.data.limit), true, name);
  }
});

test('batch-risks and clusters answer without parameters and keep a zero score', async () => {
  const { queryPrivacyBatchClusters } = require('../privacy-linkage');
  const calls = [];
  const app = express();
  app.locals.pool = { query: async (sql, params) => { calls.push(params); return { rows: [] }; } };
  app.locals.queryPrivacyBatchClusters = queryPrivacyBatchClusters;
  app.use(require('../routes/privacy'));
  await withServer(app, async (base) => {
    for (const path of ['batch-risks', 'clusters']) {
      calls.length = 0;
      assert.equal((await fetch(`${base}/api/privacy/${path}`)).status, 200, path);
      assert.deepEqual(calls[0].slice(1), [35, 21]);
      calls.length = 0;
      assert.equal((await fetch(`${base}/api/privacy/${path}?minScore=0&limit=5`)).status, 200, path);
      assert.deepEqual(calls[0].slice(1), [0, 6]);
    }
  });
});

test('cross-chain stats, inflows and outflows come from stored swaps, never the provider', async () => {
  const app = express();
  const queries = [];
  app.locals.pool = {
    query: async (sql, params) => {
      queries.push({ sql, params });
      if (sql.includes('SELECT payload')) return { rows: [{ payload: { depositAddress: 'a', status: 'SUCCESS' } }] };
      if (sql.includes('AS total')) return { rows: [{ total: 101 }] };
      if (sql.includes('GROUP BY 1,2')) return { rows: [
        { direction: 'inflow', chain: 'btc', swaps: 2, usd: '10.5', zec: '0.02' },
        { direction: 'inflow', chain: 'newchain', swaps: 1, usd: '20', zec: '0.04' },
        { direction: 'outflow', chain: 'eth', swaps: 3, usd: null, zec: '1' }] };
      if (sql.includes('max(last_seen_at)')) return { rows: [{ seen: '2026-12-22T13:00:00Z' }] };
      return { rows: [{ deposit_address: 'd', swap_created_at: '2026-12-22T12:00:00Z', source_chain: 'zec', source_token: 'ZEC',
        source_amount: '1', source_amount_usd: '400', dest_chain: 'eth', dest_token: 'USDC', dest_amount: '399', status: 'SUCCESS' }] };
    },
  };
  app.use(require('../routes/crosschain'));
  const realFetch = global.fetch;
  global.fetch = (url, init) => {
    if (!String(url).startsWith('http://127.0.0.1')) throw new Error('unexpected provider call');
    return realFetch(url, init);
  };
  try {
    await withServer(app, async (base) => {
      const stats = await (await fetch(`${base}/api/crosschain/stats`)).json();
      assert.equal(stats.success, true);
      assert.equal(stats.totalVolume24h, 30.5);
      assert.equal(stats.volumeChange7d, null);
      assert.equal(stats.totalSwaps24h, 6);
      assert.deepEqual(stats.inflows.map((c) => c.chain), ['newchain', 'btc']);
      assert.equal(stats.recentSwaps[0].direction, 'out');
      assert.equal(stats.lastUpdated, '2026-12-22T13:00:00.000Z');
      assert.ok(stats.chainConfig);
      for (const [path, chain] of [['inflows', 'dest_chain'], ['outflows', 'source_chain']]) {
        queries.length = 0;
        const body = await (await fetch(`${base}/api/crosschain/${path}?page=2`)).json();
        assert.deepEqual([body.total, body.page, body.totalPages, body.transactions.length], [101, 2, 3, 1]);
        assert.deepEqual(queries[0].params, [50, 50]);
        assert.ok(queries[0].sql.includes(`${chain}='zec'`));
      }
      assert.equal((await fetch(`${base}/api/crosschain/inflows?page=99999`)).status, 400);
    });
  } finally { global.fetch = realFetch; }
});
