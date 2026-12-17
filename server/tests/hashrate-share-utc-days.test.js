'use strict';
// /api/mining/hashrate-share periods are N completed UTC days plus today so far.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

async function withRouter(query, fn) {
  const app = express();
  app.locals.pool = { query };
  app.locals.redisClient = null;
  app.use(require('../api/routes/mining'));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try { await fn(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise(r => server.close(r)); }
}

test('periods select completed UTC days plus today, never a rolling interval', async () => {
  const calls = [];
  await withRouter(async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [
      { day: '2026-12-14', today: '2026-12-15', miner_address: null, pool_tag: 'sluicey', block_count: '3' },
      { day: '2026-12-15', today: '2026-12-15', miner_address: null, pool_tag: null, block_count: '1' },
    ] };
  }, async base => {
    const expected = { '24h': 0, today: 0, '3d': 3, '7d': 7, '30d': 30, '90d': 90, '6m': 180, '1y': 365, bogus: 7 };
    for (const [period, days] of Object.entries(expected)) {
      const res = await fetch(`${base}/api/mining/hashrate-share?period=${period}`);
      assert.equal(res.status, 200, period);
      const data = await res.json();
      assert.deepEqual(calls.at(-1).params, [days], period);
      assert.deepEqual(data.series.map(p => [p.date, p.partial]), [['2026-12-14', false], ['2026-12-15', true]], period);
      assert.equal(data.series[0].pools['Sluicey Pool'], 1);
    }
  });
  for (const { sql } of calls) {
    assert.doesNotMatch(sql, /INTERVAL/i);
    assert.match(sql, /timestamp >= \(clock\.today - \$1::integer\) \* 86400/);
  }
});

test('all keeps the daily rollup query', async () => {
  const calls = [];
  await withRouter(async (sql, params) => { calls.push({ sql, params }); return { rows: [{ day: '2016-10-28', pool_name: 'Pool', block_count: '2' }] }; }, async base => {
    const data = await (await fetch(`${base}/api/mining/hashrate-share?period=all`)).json();
    assert.deepEqual(data.series, [{ date: '2016-10-28', totalBlocks: 2, pools: { Pool: 1 }, partial: false }]);
  });
  assert.match(calls[0].sql, /FROM analytics_history_daily/);
  assert.equal(calls[0].params, undefined);
});

test('real PostgreSQL: window starts at 00:00 UTC N days ago and today is partial', {
  skip: process.env.ORPHAN_RATES_POSTGRES !== '1' && !process.env.MINING_TEST_DATABASE_URL,
}, async t => {
  const { Client } = require('pg');
  const db = new Client(process.env.MINING_TEST_DATABASE_URL
    ? { connectionString: process.env.MINING_TEST_DATABASE_URL }
    : { host: '/tmp', database: 'postgres' });
  await db.connect();
  t.after(async () => { await db.query('ROLLBACK'); await db.end(); });
  // A non-UTC session zone must not shift day boundaries.
  await db.query(`BEGIN; SET LOCAL TIME ZONE 'Pacific/Auckland';
    CREATE TEMP TABLE blocks(height bigint, hash text, timestamp bigint, miner_address text, coinbase_hex text);
    INSERT INTO blocks(height, hash, timestamp) SELECT i, 'b'||i, (floor(extract(epoch FROM now()))::bigint / 86400) * 86400 + o
    FROM (VALUES (1, 60), (2, -60), (3, -86400 * 3 + 1), (4, -86400 * 3 - 1)) v(i, o);`);
  const today = new Date().toISOString().slice(0, 10);
  await withRouter(db.query.bind(db), async base => {
    const day = await (await fetch(`${base}/api/mining/hashrate-share?period=24h`)).json();
    assert.deepEqual(day.series.map(p => [p.date, p.totalBlocks, p.partial]), [[today, 1, true]]);
    const three = await (await fetch(`${base}/api/mining/hashrate-share?period=3d`)).json();
    assert.equal(three.series.length, 3, 'completed days 3 and 1 plus today; the block one second earlier is excluded');
    assert.equal(three.series.reduce((n, p) => n + p.totalBlocks, 0), 3);
    assert.deepEqual(three.series.map(p => p.partial), [false, false, true]);
  });
});
