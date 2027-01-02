const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { validate, schemas } = require('../validation');

async function withServer(app, run) {
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try { return await run(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise((r) => server.close(r)); }
}

for (const [path, field] of [
  ['/api/pools/turnstile', 'since'],
  ['/api/price/at', 'date'],
  ['/api/stats/shielded-count', 'since'],
  ['/api/stats/shielded-daily', 'since'],
  ['/api/stats/shielded-daily?since=2026-01-01', 'until'],
]) test(`${path} validates ${field} before reading data`, async () => {
  const app = express();
  const calls = [];
  app.locals.pool = { query: async () => { calls.push('query'); return { rows: [{ ready: true }] }; } };
  app.locals.redisClient = { isOpen: true, get: async () => { calls.push('get'); return '{}'; } };
  for (const route of ['network', 'pools', 'stats']) app.use(require(`../routes/${route}`));
  await withServer(app, async base => {
    const url = base + path + (path.includes('?') ? '&' : '?') + field + '=';
    const invalid = ['2026-02-31', 'garbage', '2026-13-01', `2026-01-01&${field}=2026-01-02`];
    if (path.includes('/stats/')) invalid.push('2026-02-31T00:00:00Z', '2026-01-01T90:00:00Z');
    else invalid.push('2026-12-20T00:00:00Z', '0000-01-01');
    for (const value of invalid) {
      const response = await fetch(url + value);
      assert.equal(response.status, 400, value);
      const body = await response.json();
      assert.ok(body.error.includes(field));
      assert.ok(!body.error.includes(value));
      if (path.includes('/stats/')) assert.equal(body.success, false);
      assert.deepEqual(calls, []);
    }
  });
});

test('calendar days and shielded timestamps retain their query boundaries', async () => {
  const app = express();
  const calls = [];
  app.locals.pool = { query: async (sql, params) => {
    calls.push(params);
    return { rows: sql.includes('AS ready') ? [{ ready: true }] : [{ total: 1 }] };
  } };
  for (const route of ['network', 'pools', 'stats']) app.use(require(`../routes/${route}`));
  await withServer(app, async base => {
    const get = async path => {
      const response = await fetch(base + '/api/' + path);
      assert.equal(response.status, 200, path);
      return response.json();
    };
    assert.equal((await get('pools/turnstile')).since, '2020-01-01');
    assert.equal((await get('pools/turnstile?since=')).since, '2020-01-01');
    await get('stats/shielded-daily?since=2026-12-20&until=');
    assert.equal((await get('pools/turnstile?since=2024-02-29')).since, '2024-02-29');
    assert.equal((await get('price/at?date=2024-02-29')).date, '2024-02-29');
    const since = '2026-12-20T00:00:00Z';
    const until = '2026-12-21T02:30:00+02:00';
    await get('stats/shielded-count?since=2026-12-20');
    await get('stats/shielded-count?since=' + since + '&detailed=true');
    await get('stats/shielded-daily?' + new URLSearchParams({ since, until }));
    const start = Date.parse(since) / 1000;
    assert.deepEqual(calls.slice(-3), [[start], [start], [start, Date.parse(until) / 1000]]);
  });
});

test('transaction lookups use lowercase IDs for every path', async () => {
  const app = express();
  const id = 'ab12'.repeat(16);
  const lookups = [];
  app.locals.pool = { query: async (sql, params) => {
    if (params) lookups.push(params[0]);
    const found = sql.includes('FROM transactions t') && params?.[0] === id;
    return { rows: found ? [{ txid: id }] : [] };
  } };
  app.locals.findLinkedTransactions = async (_, txid) => {
    lookups.push(txid);
    return { txid, totalMatches: 0 };
  };
  app.locals.callZebraRPC = async (_, [txid]) => {
    lookups.push(txid);
    return '00';
  };
  app.use(require('../routes/transactions'));
  await withServer(app, async base => {
    for (const path of ['tx/ID', 'seo/tx/ID', 'tx/ID/linkability', 'tx/ID/raw', 'tx/ID/verbose']) {
      const get = async txid => {
        const response = await fetch(base + '/api/' + path.replace('ID', txid));
        assert.equal(response.status, 200, path);
        const body = await response.json();
        assert.equal(body.txid, id);
        return body;
      };
      assert.deepEqual(await get(id.toUpperCase()), await get(id));
    }
    assert.ok(lookups.every(txid => txid === id));
    assert.equal((await fetch(base + '/api/tx/invalid/raw')).status, 400);
  });
  const upper = id.toUpperCase();
  assert.deepEqual(schemas.txRawBatch.body.parse({ txids: [upper] }).txids, [upper]);
  assert.equal(schemas.privacyLinkageEdges.query.parse({ txid: upper }).txid, upper);
});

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
