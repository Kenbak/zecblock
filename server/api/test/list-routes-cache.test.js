const miningPools = require('../mining-pools');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');

function captureRoutes(relativePath, overrides = {}) {
  const handlers = new Map();
  const middleware = [];

  function createRouter() {
    const router = {
      use(pathOrCallback) {
        if (typeof pathOrCallback === 'function') {
          middleware.push(pathOrCallback);
        }
        // router.use('/', subRouter) — routes are registered on the sub-router instance
      },
    };
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      router[method] = (route, ...callbacks) => handlers.set(`${method}:${route}`, callbacks.at(-1));
    }
    return router;
  }

  const filename = path.resolve(__dirname, '..', relativePath);
  const originalLoad = Module._load;
  Module._load = function loadWithOverrides(request, parent, isMain) {
    if (request === 'express') return { Router: createRouter };
    if (Object.prototype.hasOwnProperty.call(overrides, request)) return overrides[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[filename];
    for (const cachedPath of Object.keys(require.cache)) {
      if (cachedPath.includes(`${path.sep}routes${path.sep}transactions${path.sep}`)) {
        delete require.cache[cachedPath];
      }
    }
    require(filename);
  } finally {
    Module._load = originalLoad;
    delete require.cache[filename];
  }
  return { handlers, middleware };
}

function memoryListCache() {
  const entries = new Map();
  const calls = [];
  return {
    calls,
    async getOrLoad(options) {
      calls.push(options);
      const key = JSON.stringify([options.family, options.params]);
      if (entries.has(key)) {
        return {
          value: entries.get(key),
          state: 'HIT',
          cacheDurationMs: 0,
          loadTimings: [],
          totalDurationMs: 0,
          refreshScheduled: false,
          key,
        };
      }
      const timings = [];
      const value = await options.load({
        async measure(name, operation) {
          const result = await operation();
          timings.push({ name, durationMs: 0 });
          return result;
        },
      });
      if (options.cacheable && options.shouldCache(value)) entries.set(key, value);
      return {
        value,
        state: 'MISS',
        cacheDurationMs: 0,
        loadTimings: timings,
        totalDurationMs: 0,
        refreshScheduled: false,
        key,
      };
    },
  };
}

function recordingListCache(value = { success: true }) {
  const calls = [];
  return {
    calls,
    async getOrLoad(options) {
      calls.push(options);
      return {
        value,
        state: 'MISS',
        cacheDurationMs: 0,
        loadTimings: [],
        totalDurationMs: 0,
        refreshScheduled: false,
        key: 'recorded',
      };
    },
  };
}

function responseRecorder() {
  return {
    statusCode: 200,
    headers: new Map(),
    body: undefined,
    set(name, value) { this.headers.set(name.toLowerCase(), value); return this; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
  };
}

async function invoke(captured, route, { query = {}, locals }) {
  const req = { query, params: {}, body: {}, app: { locals } };
  const res = responseRecorder();
  for (const callback of captured.middleware) {
    await new Promise((resolve, reject) => {
      try { callback(req, res, resolve); } catch (error) { reject(error); }
    });
  }
  await captured.handlers.get(`get:${route}`)(req, res);
  return res;
}

test('transaction list preserves its payload and skips PostgreSQL on a cache hit', async () => {
  const captured = captureRoutes('routes/transactions.js');
  const listCache = memoryListCache();
  const rows = [
    { txid: 'a'.repeat(64), block_height: '100', tx_index: 2 },
    { txid: 'b'.repeat(64), block_height: '99', tx_index: 1 },
  ];
  let queryCount = 0;
  const pool = {
    async query(sql) {
      queryCount += 1;
      return sql.includes('pg_class') ? { rows: [{ count: '3' }] } : { rows };
    },
  };
  const locals = { pool, listCache };

  const miss = await invoke(captured, '/api/transactions/list', {
    query: { limit: '2' },
    locals,
  });
  const hit = await invoke(captured, '/api/transactions/list', {
    query: { limit: '2' },
    locals,
  });

  assert.equal(queryCount, 2);
  assert.deepEqual(hit.body, miss.body);
  assert.deepEqual(miss.body, {
    success: true,
    transactions: rows,
    pagination: {
      total: 3,
      totalPages: 2,
      limit: 2,
      hasNext: true,
      hasPrev: false,
      nextCursor: 99,
      nextCursorIdx: 1,
      prevCursor: 100,
      prevCursorIdx: 2,
    },
  });
  assert.equal(miss.headers.get('x-cipherscan-cache'), 'MISS');
  assert.equal(hit.headers.get('x-cipherscan-cache'), 'HIT');
  assert.deepEqual(
    [listCache.calls[0].freshTtlSeconds, listCache.calls[0].staleTtlSeconds],
    [15, 300],
  );
  assert.deepEqual(listCache.calls[0].params, {
    limit: 2,
    cursor: null,
    cursorIdx: null,
    direction: 'next',
    type: 'all',
    pqFlow: null,
    tipHeight: 0,
  });
});

test('shielded list preserves its payload and skips PostgreSQL on a cache hit', async () => {
  const captured = captureRoutes('routes/transactions.js');
  const listCache = memoryListCache();
  const row = {
    txid: 'c'.repeat(64),
    block_height: '88',
    block_time: '1700000000',
    has_sapling: false,
    has_orchard: true,
    has_ironwood: false,
    orchard_actions: '2',
    ironwood_actions: '0',
    sapling_spend_count: '1',
    sapling_output_count: '1',
  };
  let queryCount = 0;
  const pool = {
    async query(sql) {
      queryCount += 1;
      return sql.includes('COUNT(*)') ? { rows: [{ count: '1' }] } : { rows: [row] };
    },
  };
  const locals = { pool, listCache };
  const query = {
    limit: '2',
    flow_type: 'fully_shielded',
    cursor_id: '999',
    direction: 'prev',
  };

  const miss = await invoke(captured, '/api/shielded/list', { query, locals });
  const hit = await invoke(captured, '/api/shielded/list', { query, locals });

  assert.equal(queryCount, 2);
  assert.deepEqual(hit.body, miss.body);
  assert.deepEqual(miss.body, {
    success: true,
    flows: [{
      id: 0,
      txid: row.txid,
      blockHeight: 88,
      blockTime: 1700000000,
      flowType: 'fully_shielded',
      amountZec: null,
      pool: 'orchard',
      actions: 4,
      addresses: [],
    }],
    pagination: {
      total: 1,
      totalPages: 1,
      limit: 2,
      hasNext: false,
      hasPrev: false,
      nextCursor: 1700000000,
      nextCursorId: row.txid,
      prevCursor: 1700000000,
      prevCursorId: row.txid,
    },
  });
  assert.equal(miss.headers.get('x-cipherscan-cache'), 'MISS');
  assert.equal(hit.headers.get('x-cipherscan-cache'), 'HIT');
  assert.equal(listCache.calls[0].params.cursorId, null);
  assert.equal(listCache.calls[0].params.direction, 'next');
});

test('block list caches the exact response, including finalized state', async () => {
  const captured = captureRoutes('routes/blocks.js', {
    '../mining-pools': { ...miningPools, POOL_BY_ADDRESS: {},
      getPoolName: () => 'Example Pool',
      getPoolInfo: () => ({ name: 'Example Pool' }),
    },
    '../coinbase-data': { decodeCoinbaseText: () => null },
  });
  const listCache = memoryListCache();
  const block = {
    height: '100',
    hash: 'd'.repeat(64),
    timestamp: 1700000000,
    transaction_count: 2,
    miner_address: 't-test',
  };
  let queryCount = 0;
  const pool = {
    async query(sql) {
      queryCount += 1;
      return sql.includes('MAX(height)')
        ? { rows: [{ max_height: '100' }] }
        : { rows: [{ ...block }] };
    },
  };
  let rpcCount = 0;
  const locals = {
    pool,
    listCache,
    redisClient: null,
    async callZebraRPC() { rpcCount += 1; return { height: 99 }; },
  };

  const query = { limit: '1', direction: 'prev' };
  const miss = await invoke(captured, '/api/blocks/list', { query, locals });
  const hit = await invoke(captured, '/api/blocks/list', { query, locals });

  assert.equal(queryCount, 2);
  assert.equal(rpcCount, 1);
  assert.deepEqual(hit.body, miss.body);
  assert.deepEqual(miss.body, {
    success: true,
    blocks: [{ ...block, finality_status: 'NotYetFinalized', miner_pool: 'Example Pool' }],
    pagination: {
      page: 1,
      totalPages: 100,
      total: 100,
      limit: 1,
      hasNext: true,
      hasPrev: false,
      nextCursor: 100,
      prevCursor: 100,
    },
  });
  assert.equal(hit.headers.get('x-cipherscan-cache'), 'HIT');
  assert.equal(listCache.calls[0].params.direction, 'next');
});

test('rich list preserves calculations and skips all three queries on a cache hit', async () => {
  const captured = captureRoutes('routes/address.js');
  const listCache = memoryListCache();
  let queryCount = 0;
  const pool = {
    async query(sql) {
      queryCount += 1;
      if (sql.includes('LEFT JOIN address_labels')) {
        return { rows: [{
          address: 't-rich',
          balance: '500000000',
          total_received: '700000000',
          total_sent: '200000000',
          tx_count: '4',
          first_seen: 10,
          last_seen: 20,
          label: null,
          category: null,
          description: null,
          verified: false,
          logo_url: null,
        }] };
      }
      if (sql.includes('COUNT(*)')) return { rows: [{ count: '1' }] };
      return { rows: [{ top10: '500000000', top100: '500000000', total_addressed: '800000000', direct_addressless: '200000000', total_transparent: '1000000000' }] };
    },
  };
  const locals = { pool, listCache };

  const miss = await invoke(captured, '/api/rich-list', { query: { limit: '1' }, locals });
  const hit = await invoke(captured, '/api/rich-list', { query: { limit: '1' }, locals });

  assert.equal(queryCount, 3);
  assert.deepEqual(hit.body, miss.body);
  assert.equal(miss.body.addresses[0].balance, 5);
  assert.equal(miss.body.addresses[0].balanceZat, '500000000');
  assert.equal(miss.body.addresses[0].totalReceivedZat, '700000000');
  assert.equal(miss.body.addresses[0].totalSentZat, '200000000');
  assert.deepEqual(miss.body.concentration, {
    top10: 5,
    top10Zat: '500000000',
    top100: 5,
    top100Zat: '500000000',
    totalTransparent: 10,
    totalTransparentZat: '1000000000',
    totalAddressed: 8,
    totalAddressedZat: '800000000',
    directAddressless: 2,
    directAddresslessZat: '200000000',
    top10Pct: 50,
    top100Pct: 50,
  });
  assert.equal(hit.headers.get('x-cipherscan-cache'), 'HIT');
  assert.deepEqual(
    [listCache.calls[0].freshTtlSeconds, listCache.calls[0].staleTtlSeconds],
    [60, 600],
  );
});

test('all cursor-based list routes use the archive TTL policy', async () => {
  const transactions = captureRoutes('routes/transactions.js');
  const blocks = captureRoutes('routes/blocks.js', {
    '../mining-pools': { ...miningPools, POOL_BY_ADDRESS: {}, getPoolName: () => null, getPoolInfo: () => null },
    '../coinbase-data': { decodeCoinbaseText: () => null },
  });
  const listCache = recordingListCache();
  const locals = { pool: {}, listCache, redisClient: null, callZebraRPC: null };

  await invoke(transactions, '/api/transactions/list', {
    query: { cursor: '100', cursor_idx: '2' },
    locals,
  });
  await invoke(transactions, '/api/shielded/list', {
    query: { cursor: '1700000000', cursor_id: '2' },
    locals,
  });
  await invoke(blocks, '/api/blocks/list', {
    query: { cursor: '100' },
    locals,
  });

  assert.equal(listCache.calls.length, 3);
  for (const call of listCache.calls) {
    assert.equal(call.cacheable, true);
    assert.equal(call.freshTtlSeconds, 300);
    assert.equal(call.staleTtlSeconds, 3600);
  }
});

test('malformed list identities are normalized safely and marked uncacheable', async () => {
  const transactions = captureRoutes('routes/transactions.js');
  const blocks = captureRoutes('routes/blocks.js', {
    '../mining-pools': { ...miningPools, POOL_BY_ADDRESS: {}, getPoolName: () => null, getPoolInfo: () => null },
    '../coinbase-data': { decodeCoinbaseText: () => null },
  });
  const addresses = captureRoutes('routes/address.js');
  const listCache = recordingListCache();
  const mockPool = { query: async () => ({ rows: [] }) };
  const locals = { pool: mockPool, listCache, redisClient: null, callZebraRPC: null };

  await invoke(transactions, '/api/transactions/list', {
    query: { limit: '10items' },
    locals,
  });
  await invoke(transactions, '/api/shielded/list', {
    query: { min_zec: '1e2' },
    locals,
  });
  await invoke(blocks, '/api/blocks/list', {
    query: { cursor: 'garbage', direction: 'sideways' },
    locals,
  });
  await invoke(addresses, '/api/rich-list', {
    query: { offset: '9'.repeat(400) },
    locals,
  });

  assert.equal(listCache.calls.length, 4);
  assert.ok(listCache.calls.every(({ cacheable }) => cacheable === false));
  assert.equal(listCache.calls[2].params.cursor, null);
  // The shared safe-offset parser (server/api/lib/pagination.js) always
  // normalizes offset to a bounded finite number — an overflowing 400-digit
  // offset parses to a non-finite value internally and falls back to 0,
  // rather than propagating Infinity/null into the cache key. Malformed
  // input is still correctly marked uncacheable above regardless of what
  // this normalizes to.
  assert.equal(listCache.calls[3].params.offset, 0);
});

function loadingListCache() {
  return { async getOrLoad(o) { return { value: await o.load({ measure: (_n, fn) => fn() }), state: 'MISS', cacheDurationMs: 0, loadTimings: [], totalDurationMs: 0, refreshScheduled: false, key: 'k' }; } };
}

const flowRow = (id, time) => ({ id: String(id), txid: String(id).padStart(64, 'a'), block_height: 10, block_time: time, flow_type: 'shield', amount_zat: '1', pool: 'orchard', transparent_addresses: [] });
const fullyRow = (txid, time) => ({ id: 0, txid, block_height: 10, block_time: time, flow_type: 'fully_shielded', amount_zat: null, pool: 'orchard', transparent_addresses: [] });

test('default shielded list reads a bounded window per side, merges them, and caches the slow count', async () => {
  const captured = captureRoutes('routes/transactions.js');
  const sqls = [];
  const pool = {
    async query(sql, params) {
      sqls.push({ sql, params });
      if (sql.includes('reltuples')) return { rows: [{ count: '10' }] };
      if (sql.includes('COUNT(*)')) return { rows: [{ count: '5' }] };
      if (sql.includes('WITH candidates')) return { rows: [{ ...flowRow(9, 300), window_rows: '3' }, { ...flowRow(8, 100), window_rows: '3' }] };
      if (sql.includes("'fully_shielded' as flow_type")) return { rows: [fullyRow('f'.repeat(64), 200)] };
      return { rows: [] };
    },
  };
  const locals = { pool, listCache: loadingListCache() };

  const first = await invoke(captured, '/api/shielded/list', { query: { limit: '20' }, locals });
  await invoke(captured, '/api/shielded/list', { query: { limit: '20', cursor: '1700000000', cursor_id: '7', cursor_txid: 'a'.repeat(64) }, locals });

  // Newest first across both sides.
  assert.deepEqual(first.body.flows.map((f) => f.blockTime), [300, 200, 100]);
  const windows = sqls.filter((q) => q.sql.includes('WITH candidates'));
  assert.equal(windows.length, 2);
  assert.match(windows[0].sql, /ORDER BY sf\.block_time DESC, sf\.id DESC\s+LIMIT \$1\)/);
  assert.deepEqual(windows[0].params, [80, 20]);
  assert.match(windows[1].sql, /\(sf\.block_time, sf\.id\) < \(\$1, \$2\)/);
  assert.deepEqual(windows[1].params, [1700000000, 7, 80, 20]);
  const fully = sqls.filter((q) => q.sql.includes("'fully_shielded' as flow_type"));
  assert.match(fully[1].sql, /\(t\.block_time, 0, t\.txid\) < \(\$2, \$3, \$4\)/);
  assert.deepEqual(fully[1].params, [20, 1700000000, 7, 'a'.repeat(64)]);
  // A short window that covered every candidate is final: no exact fallback.
  assert.equal(sqls.filter((q) => /JOIN transactions t ON/.test(q.sql) && !q.sql.includes('COUNT')).length, 0);
  // The exact fully shielded COUNT ran once for both requests.
  assert.equal(sqls.filter((q) => q.sql.includes('COUNT(*)')).length, 1);
});

test('a full window that cannot fill the page falls back to the exact join', async () => {
  const captured = captureRoutes('routes/transactions.js');
  const sqls = [];
  const pool = {
    async query(sql, params) {
      sqls.push({ sql, params });
      if (sql.includes('COUNT(*)')) return { rows: [{ count: '5' }] };
      // 8 candidates read (the whole window for limit 2) but none canonical.
      if (sql.includes('WITH candidates')) return { rows: [] };
      if (sql.includes('JOIN transactions t ON')) return { rows: [flowRow(3, 50), flowRow(2, 40)] };
      return { rows: [] };
    },
  };
  const res = await invoke(captured, '/api/shielded/list', { query: { limit: '2', flow_type: 'shield' }, locals: { pool, listCache: loadingListCache() } });
  const exact = sqls.find((q) => q.sql.includes('JOIN transactions t ON') && !q.sql.includes('COUNT'));
  assert.ok(exact, 'exact query ran');
  assert.deepEqual(exact.params, ['shield', 2]);
  assert.deepEqual(res.body.flows.map((f) => f.blockTime), [50, 40]);
});

test('previous page of the default shielded list reads both sides oldest-first, then reverses', async () => {
  const captured = captureRoutes('routes/transactions.js');
  const sqls = [];
  const pool = {
    async query(sql) {
      sqls.push(sql);
      if (sql.includes('WITH candidates')) return { rows: [{ ...flowRow(1, 100), window_rows: '1' }] };
      if (sql.includes("'fully_shielded' as flow_type")) return { rows: [fullyRow('f'.repeat(64), 200)] };
      return { rows: [{ count: '2' }] };
    },
  };
  const res = await invoke(captured, '/api/shielded/list', { query: { limit: '2', cursor: '50', cursor_id: '0', direction: 'prev' }, locals: { pool, listCache: loadingListCache() } });
  assert.ok(sqls.some((q) => /\(sf\.block_time, sf\.id\) > \(\$1, \$2\)/.test(q)));
  assert.ok(sqls.some((q) => /ORDER BY t\.block_time ASC, t\.txid ASC/.test(q)));
  assert.deepEqual(res.body.flows.map((f) => f.blockTime), [200, 100]);
});

test('filtered transaction counts run once and are reused', async () => {
  const captured = captureRoutes('routes/transactions.js');
  const sqls = [];
  const pool = { async query(sql) { sqls.push(sql); return sql.includes('COUNT(*)') ? { rows: [{ count: '7' }] } : { rows: [] }; } };
  const listCache = { async getOrLoad(o) { return { value: await o.load({ measure: (_n, fn) => fn() }), state: 'MISS', cacheDurationMs: 0, loadTimings: [], totalDurationMs: 0, refreshScheduled: false, key: 'k' }; } };
  const locals = { pool, listCache };
  const a = await invoke(captured, '/api/transactions/list', { query: { type: 'shielded' }, locals });
  await invoke(captured, '/api/transactions/list', { query: { type: 'shielded', cursor: '100', cursor_idx: '0' }, locals });
  assert.equal(a.body.pagination.total, 7);
  assert.equal(sqls.filter((s) => s.includes('COUNT(*)')).length, 1);
});

test('an expired count is served at once and refreshed once in the background', async () => {
  const { _cachedCount: cachedCount, _countCache: cache } = require('../routes/transactions/tx-lists');
  cache.clear();
  let clock = 0;
  const now = () => clock;
  let calls = 0;
  let release;
  const pool = { query: () => { calls += 1; const n = calls; return n === 1 ? Promise.resolve({ rows: [{ count: '10' }] }) : new Promise((r) => { release = () => r({ rows: [{ count: '11' }] }); }); } };
  assert.equal(await cachedCount(pool, 'SELECT COUNT(*) x', [], now), 10);
  clock = 11 * 60 * 1000; // past the 10-minute TTL
  assert.equal(await cachedCount(pool, 'SELECT COUNT(*) x', [], now), 10); // stale, no wait
  assert.equal(await cachedCount(pool, 'SELECT COUNT(*) x', [], now), 10); // still one refresh in flight
  assert.equal(calls, 2);
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(await cachedCount(pool, 'SELECT COUNT(*) x', [], now), 11);
  assert.equal(calls, 2);
});
