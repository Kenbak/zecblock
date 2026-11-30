'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

// The 2026-11-26 testnet stall: the writer crash-looped for about 48 hours
// while /health said ok. Deep health must report the stale data.
test('deep health reports indexer freshness and degrades (HTTP 200) when the writer stops', async () => {
  const previous = process.env.NETWORK;
  process.env.NETWORK = 'testnet';
  const now = Math.floor(Date.now() / 1000);
  let clocks = { last_indexed_height: '4681474', last_seen_rpc_tip: '4681474', last_success_at: String(now - 30), last_tip_check_at: String(now - 5), pending_work_since: 'none' };
  const app = express();
  app.locals.pool = { query: async sql => ({ rows: /indexer_state WHERE key = ANY/.test(sql) ? Object.entries(clocks).map(([key, value]) => ({ key, value })) : [] }) };
  app.locals.chainTip = { height: 4681474 };
  app.locals.callZebraRPC = async () => 4681474;
  delete require.cache[require.resolve('../routes/blocks')];
  app.use(require('../routes/blocks'));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const get = async () => { const r = await fetch(`http://127.0.0.1:${server.address().port}/health/deep`); return { code: r.status, body: await r.json() }; };
  try {
    let r = await get();
    assert.equal(r.code, 200);
    assert.equal(r.body.status, 'healthy');
    assert.equal(r.body.checks.indexer.status, 'fresh');
    assert.equal(r.body.checks.indexer.indexed_height, 4681474);
    assert.ok(r.body.checks.indexer.heartbeat_age_seconds <= 10);

    clocks = { ...clocks, last_tip_check_at: String(now - 2 * 86400), last_success_at: String(now - 2 * 86400) };
    r = await get();
    assert.equal(r.code, 200, 'stale data degrades but must not fail the release gate');
    assert.equal(r.body.status, 'degraded');
    assert.equal(r.body.checks.indexer.status, 'stale');
    assert.deepEqual(r.body.checks.indexer.reasons, ['tip_heartbeat_stale']);

    clocks = {};
    r = await get();
    assert.equal(r.body.status, 'degraded');
    assert.deepEqual(r.body.checks.indexer.reasons, ['invalid_state']);
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.NETWORK; else process.env.NETWORK = previous;
  }
});
