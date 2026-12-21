'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const analyticsRouter = require('../routes/analytics');
const migrationRouter = require('../routes/migration');
const { createChainTipState, createRawMempoolTracker } = require('../lib/ws-state');

async function withApp(configureApp, fn) {
  const app = express();
  configureApp(app);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

test('analytics routes allowlist period before constructing Redis cache keys', async () => {
  const redisGets = [];
  const redisSets = [];
  const fakeRedis = {
    isOpen: true,
    async get(key) {
      redisGets.push(key);
      return null;
    },
    async setEx(key, ttl, value) {
      redisSets.push({ key, ttl, value });
    },
  };

  const fakePool = {
    async query(sql) {
      if (sql.includes('to_regclass')) return { rows: [{ available: false }] };
      if (sql.includes('total_blocks')) {
        return { rows: [{ total_blocks: 10, total_txs: 20, first_block: 1700000000, last_block: 1700001000 }] };
      }
      return { rows: [] };
    },
  };

  await withApp((app) => {
    app.locals.pool = fakePool;
    app.locals.redisClient = fakeRedis;
    app.use(analyticsRouter);
  }, async (base) => {
    const cases = [
      { route: '/api/analytics/anonymity-set', prefix: 'analytics:anonymity-set:', fallback: '30d' },
      { route: '/api/analytics/shielding-distribution', prefix: 'analytics:shielding-dist:', fallback: '30d' },
      { route: '/api/network/fee-distribution', prefix: 'analytics:fee-dist:v3:', fallback: '30d' },
      { route: '/api/analytics/usage-clock', prefix: 'analytics:usage-clock:v3:', fallback: '1y' },
    ];

    for (const c of cases) {
      redisGets.length = 0;
      redisSets.length = 0;

      for (const badQuery of ['?period=attacker-key-123', '?period=__proto__', '?period=toString', '?period=7d&period=30d']) {
        const res = await fetch(`${base}${c.route}${badQuery}`);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.period, c.fallback, `${c.route}${badQuery} must normalize period to ${c.fallback}`);
      }

      const expectedKey = `${c.prefix}${c.fallback}`;
      assert.ok(redisGets.length > 0);
      assert.ok(redisSets.length > 0);
      for (const key of redisGets) {
        assert.equal(key, expectedKey, `unexpected Redis GET key ${key}`);
      }
      for (const entry of redisSets) {
        assert.equal(entry.key, expectedKey, `unexpected Redis SETEX key ${entry.key}`);
      }
    }

    // Valid non-default periods still pass through cleanly.
    redisGets.length = 0;
    const validRes = await fetch(`${base}/api/analytics/usage-clock?period=6m`);
    assert.equal(validRes.status, 200);
    const validBody = await validRes.json();
    assert.equal(validBody.period, '6m');
    assert.deepEqual(redisGets, ['analytics:usage-clock:v3:6m']);
  });
});

test('migration.js never uses execSync/child_process and fetches testnet reference height asynchronously', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../routes/migration.js'), 'utf8');
  assert.equal(source.includes('execSync'), false, 'migration.js must not call execSync');
  assert.equal(source.includes('child_process'), false, 'migration.js must not import child_process');

  const prevNetwork = process.env.ZCASH_NETWORK;
  try {
    // Mainnet returns null immediately without calling gRPC or ForkMonitor.
    process.env.ZCASH_NETWORK = 'mainnet';
    migrationRouter._resetReferenceHeightCache();
    assert.equal(await migrationRouter._fetchReferenceHeight({}), null);

    // Testnet prefers ForkMonitor snapshot when testnet.zec.rocks:443 is healthy.
    process.env.ZCASH_NETWORK = 'testnet';
    migrationRouter._resetReferenceHeightCache();
    let grpcCalls = 0;
    const fromMonitor = await migrationRouter._fetchReferenceHeight({
      forkMonitor: {
        getStatus: () => [
          { host: 'testnet.zec.rocks:443', height: 4200123, status: 'agree' },
        ],
      },
      CompactTxStreamer: function FakeClient() {
        grpcCalls += 1;
      },
      grpc: { credentials: { createSsl: () => ({}) } },
    });
    assert.equal(fromMonitor, 4200123);
    assert.equal(grpcCalls, 0);

    // Testnet falls back to async CompactTxStreamer.getLatestBlock, coalesces concurrent
    // callers, passes a deadline, and closes the gRPC client.
    migrationRouter._resetReferenceHeightCache();
    let closedCount = 0;
    let sawDeadline = false;
    let releaseGrpc = null;
    function FakeCompactTxStreamer(url) {
      assert.equal(url, 'testnet.zec.rocks:443');
      grpcCalls += 1;
      this.getLatestBlock = (_req, opts, cb) => {
        sawDeadline = opts?.deadline instanceof Date;
        releaseGrpc = () => cb(null, { height: '4200999' });
      };
      this.close = () => {
        closedCount += 1;
      };
    }

    const locals = {
      forkMonitor: { getStatus: () => [{ host: 'testnet.zec.rocks:443', height: null, status: 'pending' }] },
      CompactTxStreamer: FakeCompactTxStreamer,
      grpc: { credentials: { createSsl: () => ({}) } },
    };

    const p1 = migrationRouter._fetchReferenceHeight(locals);
    const p2 = migrationRouter._fetchReferenceHeight(locals);
    assert.equal(grpcCalls, 1, 'concurrent callers must coalesce onto a single gRPC request');
    releaseGrpc();
    const [h1, h2] = await Promise.all([p1, p2]);
    assert.equal(h1, 4200999);
    assert.equal(h2, 4200999);
    assert.equal(sawDeadline, true);
    assert.equal(closedCount, 1);

    // gRPC failures degrade gracefully to null without throwing.
    migrationRouter._resetReferenceHeightCache();
    let errorClosed = 0;
    function FailingStreamer() {
      this.getLatestBlock = (_req, _opts, cb) => cb(new Error('DEADLINE_EXCEEDED'));
      this.close = () => { errorClosed += 1; };
    }
    const failedHeight = await migrationRouter._fetchReferenceHeight({
      CompactTxStreamer: FailingStreamer,
      grpc: { credentials: { createSsl: () => ({}) } },
    });
    assert.equal(failedHeight, null);
    assert.equal(errorClosed, 1);
  } finally {
    migrationRouter._resetReferenceHeightCache();
    if (prevNetwork === undefined) delete process.env.ZCASH_NETWORK;
    else process.env.ZCASH_NETWORK = prevNetwork;
  }
});

test('createChainTipState serves initial WS tip from memory with 0 DB queries and coalesces cold-boot seeds', async () => {
  let dbCalls = 0;
  let releaseQuery = null;
  const observed = [];

  const tipState = createChainTipState({
    queryLatestBlock: async () => {
      dbCalls += 1;
      return new Promise((resolve) => {
        releaseQuery = () => resolve({ height: '3500000', hash: 'aa'.repeat(32), timestamp: '1760000000' });
      });
    },
    onChange: (tip) => observed.push(tip),
    nowSeconds: () => 1760000050,
  });

  // Simulate a reconnect storm before boot seeding finishes: 50 concurrent WS clients
  // must share ONE database query instead of issuing 50 primary/replica queries.
  const storm = Array.from({ length: 50 }, () => tipState.getInitialTip());
  assert.equal(dbCalls, 1);
  releaseQuery();
  const results = await Promise.all(storm);
  assert.equal(results[0].height, 3500000);
  assert.equal(results[49].timestamp, 1760000000);

  // Subsequent WS connections read directly from memory with ZERO DB queries.
  const warm = await tipState.getInitialTip();
  assert.deepEqual(warm, { height: 3500000, hash: 'aa'.repeat(32), timestamp: 1760000000 });
  assert.equal(dbCalls, 1);

  // Partial block broadcast updates height/hash with a fresh timestamp; full row
  // self-correction overwrites with the authoritative block timestamp.
  tipState.updateFromBlock({ height: 3500001, hash: 'bb'.repeat(32) });
  assert.deepEqual(tipState.get(), { height: 3500001, hash: 'bb'.repeat(32), timestamp: 1760000050 });
  tipState.updateFromBlock({ height: 3500001, hash: 'bb'.repeat(32), timestamp: 1760000025 });
  assert.deepEqual(tipState.get(), { height: 3500001, hash: 'bb'.repeat(32), timestamp: 1760000025 });
  assert.ok(observed.length >= 3);
});

test('createRawMempoolTracker decrements at most once when both error and close fire on one socket', () => {
  const tracker = createRawMempoolTracker();
  const wsA = { subscriptions: new Set() };
  const wsB = { subscriptions: new Set() };

  assert.equal(tracker.subscribe(wsA), true);
  assert.equal(tracker.subscribe(wsA), false, 'duplicate subscribe is a no-op');
  assert.equal(tracker.subscribe(wsB), true);
  assert.equal(tracker.getCount(), 2);

  // Socket A errors and then closes: must decrement only once, preserving Socket B.
  assert.equal(tracker.cleanup(wsA), true);
  assert.equal(tracker.cleanup(wsA), false);
  assert.equal(tracker.getCount(), 1);
  assert.equal(wsA.subscriptions.has('raw_mempool'), false);
  assert.equal(wsB.subscriptions.has('raw_mempool'), true);

  // Socket B unsubscribes explicitly, then closes: must not underflow.
  assert.equal(tracker.unsubscribe(wsB), true);
  assert.equal(tracker.cleanup(wsB), false);
  assert.equal(tracker.getCount(), 0);
});
