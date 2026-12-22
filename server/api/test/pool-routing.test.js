const assert = require('node:assert/strict');
const test = require('node:test');

/**
 * pool-routing.js keeps its circuit-breaker/replica state as module-level
 * singletons (by design — it's meant to be configured once at server
 * startup). To keep each test case isolated, every test gets a fresh
 * module instance via the require-cache trick rather than sharing state
 * across test cases within this file.
 */
function freshPoolRouting() {
  const modulePath = require.resolve('../pool-routing');
  delete require.cache[modulePath];
  return require(modulePath);
}

function fakePool(overrides = {}) {
  return {
    query: async () => ({ rows: [] }),
    connect: async () => ({ release: () => {} }),
    on: () => {},
    totalCount: 0,
    idleCount: 0,
    waitingCount: 0,
    ...overrides,
  };
}

test('withTimeout resolves with the underlying value when it settles first', async () => {
  const routing = freshPoolRouting();
  const result = await routing.withTimeout(Promise.resolve('ok'), 50, 'op');
  assert.equal(result, 'ok');
});

test('withTimeout rejects with a labeled error once the bound elapses, regardless of the underlying promise', async () => {
  const routing = freshPoolRouting();
  const neverSettles = new Promise(() => {});
  await assert.rejects(
    routing.withTimeout(neverSettles, 20, 'replica health check'),
    /replica health check timed out after 20ms/,
  );
});

test('withTimeout does not surface an unhandled rejection when the underlying promise rejects after the timeout wins', async () => {
  const routing = freshPoolRouting();
  let rejectLate;
  const late = new Promise((_, reject) => { rejectLate = reject; });

  await assert.rejects(routing.withTimeout(late, 10, 'op'));

  // If this rejection is unobserved, Node emits an 'unhandledRejection' —
  // fail the test explicitly if that happens instead of relying on the
  // process-level warning alone.
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  rejectLate(new Error('replica connection dropped after the deadline'));
  await new Promise((resolve) => setImmediate(resolve));
  process.off('unhandledRejection', onUnhandled);
  assert.deepEqual(unhandled, []);
});

test('getWritePool throws until configured, then returns exactly the configured primary', () => {
  const routing = freshPoolRouting();
  assert.throws(() => routing.getWritePool(), /primary pool not configured/);

  const primary = fakePool();
  routing.configure({ primary });
  assert.equal(routing.getWritePool(), primary);
  assert.equal(routing.hasReplica(), false);
  assert.equal(routing.getReadPool(), primary, 'falls back to primary with no replica configured');
});

test('queryWithReplicaFallback routes to a healthy replica and never touches the primary', async () => {
  const routing = freshPoolRouting();
  const primaryCalls = [];
  const replicaCalls = [];
  const primary = fakePool({ query: async (text) => { primaryCalls.push(text); return { rows: [{ h: 100 }] }; } });
  const replica = fakePool({ query: async (text) => { replicaCalls.push(text); return { rows: [{ h: 100 }] }; } });
  routing.configure({ primary, replica });

  const result = await routing.queryWithReplicaFallback('SELECT MAX(height) AS h FROM blocks');
  assert.deepEqual(result.rows, [{ h: 100 }]);
  assert.equal(replicaCalls.length, 1);
  assert.equal(primaryCalls.length, 0);
});

test('queryWithReplicaFallback falls back to the primary on a replica error, and opens the circuit after repeated failures', async () => {
  const routing = freshPoolRouting();
  const primaryCalls = [];
  const primary = fakePool({ query: async (text) => { primaryCalls.push(text); return { rows: [{ ok: 1 }] }; } });
  const replica = fakePool({ query: async () => { throw new Error('replica unreachable'); } });
  routing.configure({ primary, replica });

  assert.equal(routing.getCircuitState().state, 'CLOSED');

  // Each failed replica attempt falls back to the primary immediately —
  // callers never see the replica's error.
  for (let i = 0; i < 3; i += 1) {
    const result = await routing.queryWithReplicaFallback('SELECT 1');
    assert.deepEqual(result.rows, [{ ok: 1 }]);
  }
  assert.equal(primaryCalls.length, 3);

  const circuit = routing.getCircuitState();
  assert.equal(circuit.state, 'OPEN', 'three consecutive failures must open the circuit');
  assert.equal(circuit.consecutiveFailures, 3);
});

test('replicaLagBlocks computes the height difference and caches the result for the check interval', async () => {
  const routing = freshPoolRouting();
  let replicaCallCount = 0;
  const primary = fakePool({ query: async () => ({ rows: [{ h: '110' }] }) });
  const replica = fakePool({
    query: async () => {
      replicaCallCount += 1;
      return { rows: [{ h: '107' }] };
    },
  });
  routing.configure({ primary, replica });

  const lag = await routing.replicaLagBlocks();
  assert.equal(lag, 3);
  assert.equal(replicaCallCount, 1);

  // An immediate second call is well within LAG_CHECK_INTERVAL_MS (30s) and
  // must be served from cache, not re-query the replica.
  const cachedLag = await routing.replicaLagBlocks();
  assert.equal(cachedLag, 3);
  assert.equal(replicaCallCount, 1, 'cached lag must not re-query the replica');
});

test('replicaLagBlocks returns Infinity (never a false "in sync") when the comparison query fails', async () => {
  const routing = freshPoolRouting();
  const primary = fakePool({ query: async () => ({ rows: [{ h: 100 }] }) });
  const replica = fakePool({ query: async () => { throw new Error('replica connection reset'); } });
  routing.configure({ primary, replica });

  const lag = await routing.replicaLagBlocks();
  assert.equal(lag, Infinity);
});

test('replicaLagBlocks is a no-op returning 0 when no replica is configured', async () => {
  const routing = freshPoolRouting();
  routing.configure({ primary: fakePool() });
  assert.equal(await routing.replicaLagBlocks(), 0);
});

test('createSmartReadPool falls back to the primary on ANY replica query error, without throwing to the caller', async () => {
  const routing = freshPoolRouting();
  const primaryCalls = [];
  const primary = fakePool({ query: async (text) => { primaryCalls.push(text); return { rows: [{ ok: true }] }; } });
  const replica = fakePool({ query: async () => { throw new Error('replica down'); } });
  routing.configure({ primary, replica });

  const smartPool = routing.createSmartReadPool();
  const result = await smartPool.query('SELECT 1');
  assert.deepEqual(result.rows, [{ ok: true }]);
  assert.equal(primaryCalls.length, 1);
});

test('configureFromEnv lets PostgreSQL cancel a slow replica query before the client gives up', () => {
  const routing = freshPoolRouting();
  const originalUrl = process.env.REPLICA_DATABASE_URL;
  process.env.REPLICA_DATABASE_URL = 'postgres://user:pass@127.0.0.1:5999/nonexistent_test_db';

  try {
    routing.configureFromEnv({ primary: fakePool() });
    assert.equal(routing.hasReplica(), true);

    const replicaPool = routing.getReadPool();
    assert.equal(replicaPool.options.statement_timeout, routing.REPLICA_QUERY_TIMEOUT_MS);
    assert.equal(replicaPool.options.query_timeout, routing.REPLICA_CLIENT_TIMEOUT_MS);
    assert.ok(replicaPool.options.query_timeout > replicaPool.options.statement_timeout);
    assert.equal(replicaPool.options.application_name, 'cipherscan-api-replica');

    // Never actually connects during this test — release the (unconnected)
    // pool's resources immediately rather than leaving it dangling.
    replicaPool.end().catch(() => {});
  } finally {
    if (originalUrl === undefined) delete process.env.REPLICA_DATABASE_URL;
    else process.env.REPLICA_DATABASE_URL = originalUrl;
  }
});

test('configureFromEnv without REPLICA_DATABASE_URL leaves the routing single-primary', () => {
  const routing = freshPoolRouting();
  const originalUrl = process.env.REPLICA_DATABASE_URL;
  delete process.env.REPLICA_DATABASE_URL;

  try {
    routing.configureFromEnv({ primary: fakePool() });
    assert.equal(routing.hasReplica(), false);
    assert.deepEqual(routing.getCircuitState(), {
      state: 'CLOSED',
      consecutiveFailures: 0,
      openedAt: null,
      replicaConfigured: false,
      replicaRole: 'not_configured',
      replicaBehind: false,
      cachedLagBlocks: 0,
    });
  } finally {
    if (originalUrl === undefined) delete process.env.REPLICA_DATABASE_URL;
    else process.env.REPLICA_DATABASE_URL = originalUrl;
  }
});

test('an environment replica is ineligible for reads until PostgreSQL confirms it is in recovery', async () => {
  const routing = freshPoolRouting();
  const primaryCalls = [];
  const primary = fakePool({ query: async (text) => { primaryCalls.push(text); return { rows: [{ source: 'primary' }] }; } });
  const replica = fakePool({ query: async (text) => {
    if (text.includes('pg_is_in_recovery')) return { rows: [{ in_recovery: false }] };
    return { rows: [{ source: 'replica' }] };
  } });

  routing.configure({ primary, replica });
  assert.equal(await routing.verifyReplicaRole(), false);
  assert.equal(routing.getCircuitState().replicaRole, 'not_in_recovery');

  const result = await routing.queryWithReplicaFallback('SELECT data FROM blocks');
  assert.deepEqual(result.rows, [{ source: 'primary' }]);
  assert.deepEqual(primaryCalls, ['SELECT data FROM blocks']);
});

test('HALF_OPEN admits a single probe, routes concurrent reads to primary, and re-opens to OPEN on failed probe', async () => {
  const routing = freshPoolRouting();
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;

  try {
    let primaryCount = 0;
    let replicaCount = 0;
    let releaseProbe = null;
    let probeMode = 'fail';

    const primary = fakePool({
      query: async () => {
        primaryCount += 1;
        return { rows: [{ source: 'primary' }] };
      },
    });
    const replica = fakePool({
      query: async () => {
        replicaCount += 1;
        if (probeMode === 'pending-fail') {
          await new Promise((resolve) => { releaseProbe = resolve; });
          throw new Error('replica still broken');
        }
        if (probeMode === 'succeed') {
          return { rows: [{ source: 'replica' }] };
        }
        throw new Error('replica down');
      },
    });

    routing.configure({ primary, replica });

    // Trip CLOSED -> OPEN
    for (let i = 0; i < routing.FAILURE_THRESHOLD; i += 1) {
      await routing.queryWithReplicaFallback('SELECT 1');
    }
    assert.equal(routing.getCircuitState().state, 'OPEN');
    assert.equal(replicaCount, routing.FAILURE_THRESHOLD);

    // Advance past OPEN_DURATION_MS so the next query probes in HALF_OPEN.
    now += routing.OPEN_DURATION_MS + 1;

    // Metric getters must be pure read-only and never flip OPEN -> HALF_OPEN.
    const smart = routing.createSmartReadPool();
    void smart.totalCount;
    void smart.idleCount;
    void smart.waitingCount;
    assert.equal(routing.getCircuitState().state, 'OPEN');

    probeMode = 'pending-fail';
    const probePromise = routing.queryWithReplicaFallback('SELECT probe');
    assert.equal(routing.getCircuitState().state, 'HALF_OPEN');

    // Concurrent query while probe is in flight must go straight to primary.
    const concurrentResult = await routing.queryWithReplicaFallback('SELECT concurrent');
    assert.deepEqual(concurrentResult.rows, [{ source: 'primary' }]);
    assert.equal(replicaCount, routing.FAILURE_THRESHOLD + 1, 'only one probe may hit replica during HALF_OPEN');

    // Failing the probe must re-OPEN the circuit and reset the backoff window.
    releaseProbe();
    const probeFallback = await probePromise;
    assert.deepEqual(probeFallback.rows, [{ source: 'primary' }]);
    assert.equal(routing.getCircuitState().state, 'OPEN');
    assert.equal(routing.getCircuitState().openedAt, now);

    // Immediately after re-opening, queries must stay on primary (no HALF_OPEN loop).
    const afterReopen = await routing.queryWithReplicaFallback('SELECT after_reopen');
    assert.deepEqual(afterReopen.rows, [{ source: 'primary' }]);
    assert.equal(replicaCount, routing.FAILURE_THRESHOLD + 1);

    // Advance past the new backoff window and verify a succeeding probe closes the circuit.
    now += routing.OPEN_DURATION_MS + 1;
    probeMode = 'succeed';
    const recovered = await routing.queryWithReplicaFallback('SELECT recover');
    assert.deepEqual(recovered.rows, [{ source: 'replica' }]);
    assert.equal(routing.getCircuitState().state, 'CLOSED');
    assert.equal(routing.getCircuitState().consecutiveFailures, 0);
    assert.ok(primaryCount >= routing.FAILURE_THRESHOLD + 3);
  } finally {
    Date.now = realNow;
  }
});

test('statement_timeout (57014) and deterministic SQL errors are not retried on primary and do not trip the breaker', async () => {
  const routing = freshPoolRouting();
  let primaryCalls = 0;
  const primary = fakePool({
    query: async () => {
      primaryCalls += 1;
      return { rows: [{ source: 'primary' }] };
    },
  });

  for (const code of ['57014', '42P01', '22P02']) {
    const replica = fakePool({
      query: async () => {
        const err = new Error(`pg error ${code}`);
        err.code = code;
        throw err;
      },
    });
    routing.configure({ primary, replica });

    await assert.rejects(
      routing.queryWithReplicaFallback('SELECT slow_or_invalid()'),
      (err) => err.code === code,
    );
    assert.equal(primaryCalls, 0, `SQLSTATE ${code} must not retry onto the primary`);
    assert.equal(routing.getCircuitState().consecutiveFailures, 0);
    assert.equal(routing.getCircuitState().state, 'CLOSED');
  }
});

test('replica recovery conflict (40001) still falls back to primary and counts as a replica failure', async () => {
  const routing = freshPoolRouting();
  let primaryCalls = 0;
  const primary = fakePool({
    query: async () => {
      primaryCalls += 1;
      return { rows: [{ source: 'primary' }] };
    },
  });
  const replica = fakePool({
    query: async () => {
      const err = new Error('canceling statement due to conflict with recovery');
      err.code = '40001';
      throw err;
    },
  });
  routing.configure({ primary, replica });

  const result = await routing.queryWithReplicaFallback('SELECT 1');
  assert.deepEqual(result.rows, [{ source: 'primary' }]);
  assert.equal(primaryCalls, 1);
  assert.equal(routing.getCircuitState().consecutiveFailures, 1);
});

// A replica that answers every query, and a primary to compare it with.
function lagFixture() {
  const tip = { primary: 100, replica: 100, primaryHash: 'a', replicaHash: 'a' };
  const reads = { primary: 0, replica: 0 };
  const primary = fakePool({ query: async (sql) => {
    if (/MAX\(height\)/.test(sql)) return { rows: [{ h: tip.primary, hash: tip.primaryHash }] };
    reads.primary++; return { rows: [] };
  } });
  const replica = fakePool({ query: async (sql) => {
    if (/ORDER BY height DESC LIMIT 1/.test(sql)) return { rows: [{ h: tip.replica, hash: tip.replicaHash }] };
    reads.replica++; return { rows: [] };
  } });
  return { tip, reads, primary, replica };
}

test('a replica that answers but is behind gets no reads until a lag check finds it caught up', async () => {
  const routing = freshPoolRouting();
  const { tip, reads, primary, replica } = lagFixture();
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    routing.configure({ primary, replica });
    const check = () => { now += 31_000; return routing.replicaLagBlocks(); };
    tip.replica = 96;
    assert.equal(await check(), 4);
    for (let i = 0; i < 20; i++) await routing.queryWithReplicaFallback('SELECT 1');
    const client = await routing.createSmartReadPool().connect();
    client.release();
    assert.deepEqual(reads, { primary: 20, replica: 0 });
    assert.equal(routing.getCircuitState().replicaBehind, true);
    assert.equal(routing.getCircuitState().state, 'CLOSED', 'lag is not a connection failure');

    tip.replica = 100;
    await check();
    await routing.queryWithReplicaFallback('SELECT 1');
    assert.equal(reads.replica, 1, 'reads return once a lag check passes');
  } finally { Date.now = realNow; }
});

test('a replica left on a replaced block at the same height is behind after two checks, not one', async () => {
  const routing = freshPoolRouting();
  const { tip, primary, replica } = lagFixture();
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    routing.configure({ primary, replica });
    const check = async () => { now += 31_000; await routing.replicaLagBlocks(); return routing.getCircuitState().replicaBehind; };
    tip.replicaHash = 'replaced';
    assert.equal(await check(), false, 'one mismatch can be a reorg between the two reads');
    assert.equal(await check(), true);
    tip.replicaHash = 'a';
    assert.equal(await check(), false);
  } finally { Date.now = realNow; }
});

test('jobs read from the primary when the replica is behind, on a replaced block or silent', async () => {
  const { getCurrentReadPool } = require('../../lib/db-pool');
  const pool = (row) => ({ query: async () => { if (!row) throw new Error('down'); return { rows: [row] }; } });
  const primary = pool({ height: 100, hash: 'a' });
  const pick = (replica) => getCurrentReadPool({}, { primary, replica });
  const current = pool({ height: 99, hash: 'a' });
  assert.equal(await pick(current), current);
  for (const replica of [pool({ height: 90, hash: 'a' }), pool({ height: 100, hash: 'b' }), pool(null), null])
    assert.equal(await pick(replica), primary);
});
