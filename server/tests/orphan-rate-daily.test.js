const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { formatDaily, formatDailyByPool, parseDays, parseByPool, orphanRateDaily, DAILY_SQL, DAILY_BY_POOL_SQL } = require('../api/lib/orphan-rate-daily');
const { formatOrphanRates } = require('../api/lib/orphan-rates');
const { getPoolTagSql } = require('../api/mining-pools');

const viaBTC = 't1MKn34KBa8Xh4g8qU8psibBXvURafphVn7';

const DAY = 86400;
const asOf = 20_000 * DAY + 3600; // one hour into "today"

function row(dayIndex, canonical, orphans, extra = {}) {
  const start = (20_000 - dayIndex) * DAY;
  return { day_start: start, day_end: start + DAY, as_of: asOf, canonical_blocks: canonical,
    orphaned_blocks: orphans, history_start: 0, capture_start: null, ...extra };
}

test('days parameter is bounded and defaults to 60', () => {
  assert.equal(parseDays(undefined), 60);
  assert.equal(parseDays('7'), 7);
  assert.equal(parseDays('90'), 90);
  for (const bad of ['6', '91', '1.5', 'abc', '-7']) assert.equal(parseDays(bad), null, bad);
});

test('rates use canonical plus observed orphans; today is partial; no history means no rate', () => {
  const out = formatDaily([row(1, 1000, 10), row(0, 40, 0)]);
  assert.deepEqual(out.days.map(d => [d.canonicalBlocks, d.orphanedBlocks, d.partial]), [[1000, 10, false], [40, 0, true]]);
  assert.equal(out.days[0].rate, 10 / 1010);
  assert.equal(out.days[1].rate, 0, 'observed zero stays zero');
  const early = formatDaily([row(1, 1000, 10, { history_start: asOf })]);
  assert.equal(early.days[0].rate, null);
  assert.equal(formatDaily([row(0, 0, 0)]).days[0].rate, null, 'no canonical blocks, no rate');
});

test('events stay inside the charted range and NU7 appears only once activated', () => {
  const capture = (20_000 - 1) * DAY + 100;
  const out = formatDaily([row(1, 10, 0, { capture_start: capture }), row(0, 10, 0, { capture_start: capture })],
    { nu7Timestamp: 20_000 * DAY + 60 });
  assert.deepEqual(out.events.map(e => e.kind), ['capture', 'nu7']);
  assert.ok(!formatDaily([row(0, 1, 0)]).events.some(e => e.kind === 'nu7'));
});

test('byPool parameter accepts only true or false and defaults to false', () => {
  assert.equal(parseByPool(undefined), false);
  assert.equal(parseByPool(''), false);
  assert.equal(parseByPool('true'), true);
  assert.equal(parseByPool('false'), false);
  for (const bad of ['1', '0', 'TRUE', 'yes', ['true'], 'true,false']) assert.equal(parseByPool(bad), null, String(bad));
});

test('per-pool series: same dates, network totals, sorting, Unknown kept, nulls and zeros', () => {
  const rows = [
    row(2, 0, 0, { miner_address: null, tag: null }),
    row(1, 600, 4, { miner_address: viaBTC, tag: null, late_orphaned_blocks: 1 }),
    row(1, 300, 0, { miner_address: null, tag: 'sluicey' }),
    row(1, 0, 2, { miner_address: null, tag: null }),
    row(0, 20, 0, { miner_address: viaBTC, tag: null }),
    row(0, 30, 1, { miner_address: 'tUnlisted', tag: 'sluicey' }),
  ];
  const out = formatDailyByPool(rows);
  const network = formatDaily([row(2, 0, 0), row(1, 900, 6, { late_orphaned_blocks: 1 }), row(0, 50, 1)]);
  assert.deepEqual({ ...out, pools: undefined }, { ...network, pools: undefined }, 'top-level series unchanged');
  assert.deepEqual(out.pools.map(p => p.pool), ['ViaBTC', 'Sluicey Pool', 'Unknown'], 'canonical blocks descending');
  const dates = out.days.map(d => d.date);
  for (const p of out.pools) assert.deepEqual(p.days.map(d => d.date), dates, p.pool);
  for (const [i, day] of out.days.entries()) {
    for (const field of ['canonicalBlocks', 'orphanedBlocks', 'raceOrphanedBlocks', 'lateOrphanedBlocks']) {
      assert.equal(out.pools.reduce((n, p) => n + p.days[i][field], 0), day[field], field);
    }
  }
  const [via, sluicey, unknown] = out.pools;
  assert.deepEqual(via.days[1], { date: dates[1], canonicalBlocks: 600, orphanedBlocks: 4, raceOrphanedBlocks: 3,
    lateOrphanedBlocks: 1, rate: 4 / 604, raceRate: via.days[1].raceRate, partial: false });
  assert.ok(via.days[1].raceRate > 0);
  assert.equal(via.days[2].partial, true);
  assert.equal(sluicey.days[1].rate, 0, 'observed zero stays zero');
  assert.equal(sluicey.days[2].rate, 1 / 31, 'unlisted address falls back to its coinbase tag');
  assert.equal(via.days[0].rate, null, 'no blocks that day');
  assert.equal(unknown.days[1].rate, null, 'orphans without canonical blocks have no rate');
  assert.equal(unknown.days[1].orphanedBlocks, 2);
  const early = formatDailyByPool([row(0, 10, 1, { miner_address: viaBTC, tag: null, history_start: asOf })]);
  assert.equal(early.pools[0].days[0].rate, null, 'history coverage applies per pool');
  assert.equal(formatDailyByPool([row(0, 0, 0, { miner_address: null, tag: null })]).pools.length, 0);
});

test('per-pool attribution matches the orphan-rate pool table', () => {
  const groups = [[viaBTC, null], [null, 'sluicey'], ['tUnlisted', 'sluicey'], [viaBTC, 'sluicey'], [null, null], ['tUnlisted', null]];
  const daily = formatDailyByPool(groups.map(([a, t]) => row(0, 5, 1, { miner_address: a, tag: t })));
  const rates = formatOrphanRates(['24h', '7d', '30d'].flatMap(period => groups.map(([a, t]) => ({
    period, window_start: 0, window_end: 1, history_start: 0, miner_address: a, tag: t, canonical_blocks: '5', orphaned_blocks: '1',
  }))));
  const table = Object.fromEntries(rates.periods[0].pools.map(p => [p.name, [p.canonicalBlocks, p.orphanedBlocks]]));
  assert.deepEqual(Object.fromEntries(daily.pools.map(p => [p.pool, [p.days[0].canonicalBlocks, p.days[0].orphanedBlocks]])), table);
  // Same SQL attribution columns as ORPHAN_RATES_SQL.
  for (const column of ['b.coinbase_hex', 'o.coinbase_hex']) assert.ok(DAILY_BY_POOL_SQL.includes(getPoolTagSql(column)), column);
  assert.ok(!DAILY_SQL.includes('miner_address'), 'network-only query unchanged');
});

async function withRoute(query, fn) {
  const app = express();
  app.locals.pool = { query };
  app.use(require('../api/routes/mining'));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try { await fn(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise(r => server.close(r)); }
}

test('a known payout address skips tag matching; an unknown one still gets it', () => {
  const { getUnnamedPoolTagSql, getPoolTagSql: tags } = require('../api/mining-pools');
  const sql = getUnnamedPoolTagSql('b.miner_address', 'b.coinbase_hex');
  assert.ok(sql.startsWith('CASE WHEN b.miner_address IN (') && sql.includes(`'${viaBTC}'`));
  assert.ok(sql.endsWith(`THEN NULL ELSE ${tags('b.coinbase_hex')} END`));
  assert.throws(() => getUnnamedPoolTagSql('b.miner_address; --', 'b.coinbase_hex'));
});

test('route: visitors share one cached result per view and block', async () => {
  const calls = [];
  const app = express();
  const store = new Map();
  app.locals.pool = { query: async () => ({ rows: [row(0, 10, 1)] }) };
  app.locals.listCache = { getOrLoad: async ({ family, params, load }) => {
    const key = family + JSON.stringify(params);
    if (!store.has(key)) { calls.push(key); store.set(key, await load()); }
    return { value: store.get(key) };
  } };
  app.use(require('../api/routes/mining'));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const get = async q => assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/mining/orphan-rates/daily${q}`)).status, 200);
    app.locals.chainTip = { height: 1, hash: 'a' };
    for (const q of ['?days=30', '?days=30', '?days=7']) await get(q);
    assert.equal(calls.length, 2);
    app.locals.chainTip = { height: 1, hash: 'b' };
    await get('?days=30');
  } finally { await new Promise(r => server.close(r)); }
  assert.equal(calls.length, 3, 'a replaced tip is a new result');
});

test('route: byPool selects the per-pool query; absent or false keeps the network response', async () => {
  const seen = [];
  await withRoute(async (sql, params) => {
    seen.push(sql);
    if (sql === DAILY_BY_POOL_SQL) return { rows: [row(0, 10, 1, { miner_address: viaBTC, tag: null })] };
    return { rows: [row(0, 10, 1)] };
  }, async base => {
    for (const q of ['', '?byPool=false']) {
      const r = await fetch(`${base}/api/mining/orphan-rates/daily${q}`);
      assert.equal(r.status, 200);
      const data = await r.json();
      assert.equal('pools' in data, false, q);
      assert.equal(data.days[0].rate, 1 / 11);
    }
    const r = await fetch(`${base}/api/mining/orphan-rates/daily?byPool=true&days=7`);
    assert.equal(r.status, 200);
    const data = await r.json();
    assert.deepEqual(data.pools.map(p => [p.pool, p.days.length]), [['ViaBTC', 1]]);
    for (const bad of ['?byPool=1', '?byPool=yes', '?byPool=true&byPool=true']) {
      const res = await fetch(`${base}/api/mining/orphan-rates/daily${bad}`);
      assert.equal(res.status, 400, bad);
      assert.equal((await res.json()).success, false);
    }
  });
  assert.deepEqual(seen, [DAILY_SQL, DAILY_SQL, DAILY_BY_POOL_SQL]);
});

test('real PostgreSQL: same orphan definition as the rate cards', {
  skip: process.env.ORPHAN_RATES_POSTGRES !== '1' && !process.env.MINING_TEST_DATABASE_URL,
}, async t => {
  const { Client } = require('pg');
  const db = new Client(process.env.MINING_TEST_DATABASE_URL
    ? { connectionString: process.env.MINING_TEST_DATABASE_URL }
    : { host: '/tmp', database: 'postgres' });
  await db.connect();
  t.after(async () => { await db.query('ROLLBACK'); await db.end(); });
  await db.query(`BEGIN;
    CREATE TEMP TABLE blocks(height bigint, hash text UNIQUE, timestamp bigint, miner_address text, coinbase_hex text);
    CREATE TEMP TABLE captured_blocks(hash text PRIMARY KEY, height bigint, timestamp bigint, miner_address text, coinbase_hex text);
    CREATE TEMP TABLE block_capture_observers(observer text, network text, collection_started_at timestamptz, heartbeat_at timestamptz, stream_connected boolean, pending_records integer);
    CREATE TEMP TABLE orphaned_blocks(hash text UNIQUE, timestamp bigint, miner_address text, coinbase_hex text, source text, consensus_valid boolean);
    CREATE TEMP TABLE block_capture_receipts(observer text, hash text, received_at timestamptz, PRIMARY KEY (observer, hash));
    INSERT INTO blocks(height,hash,timestamp) SELECT i, 'c'||i, (floor(extract(epoch FROM now()))::bigint / 86400) * 86400 - 86400 * d + 600
    FROM (VALUES (1,0),(2,0),(3,1),(4,1),(5,1),(6,20)) v(i,d);
    INSERT INTO orphaned_blocks VALUES
      ('reorged', (floor(extract(epoch FROM now()))::bigint / 86400) * 86400 - 86400 + 60, null, null, 'indexer', null),
      ('invalid', (floor(extract(epoch FROM now()))::bigint / 86400) * 86400 - 86400 + 60, null, null, 'indexer', false),
      ('external', (floor(extract(epoch FROM now()))::bigint / 86400) * 86400 + 60, null, null, 'external', true);
    INSERT INTO captured_blocks VALUES
      ('competitor', 2, (floor(extract(epoch FROM now()))::bigint / 86400) * 86400 + 60, null, null),
      ('reorged', 3, (floor(extract(epoch FROM now()))::bigint / 86400) * 86400 - 86400 + 60, null, null),
      ('c4', 4, (floor(extract(epoch FROM now()))::bigint / 86400) * 86400 - 86400 + 60, null, null),
      ('ahead', 999, (floor(extract(epoch FROM now()))::bigint / 86400) * 86400 + 60, null, null);
    INSERT INTO block_capture_observers VALUES ('local-node','mainnet', now() - interval '3 days', now(), true, 0);`);
  const out = await orphanRateDaily(db, { days: 7 });
  assert.equal(out.days.length, 7);
  const [yesterday, today] = out.days.slice(-2);
  assert.deepEqual([yesterday.canonicalBlocks, yesterday.orphanedBlocks], [3, 1], 'archive+capture deduped; invalid and canonical excluded');
  assert.deepEqual([today.canonicalBlocks, today.orphanedBlocks], [2, 1], 'capture counted; external report and unindexed height excluded');
  assert.equal(today.partial, true);
  assert.ok(out.events.some(e => e.kind === 'capture'));

  await db.query(`UPDATE blocks SET miner_address = '${viaBTC}' WHERE hash IN ('c1', 'c3');
    UPDATE captured_blocks SET miner_address = '${viaBTC}' WHERE hash = 'competitor';
    UPDATE orphaned_blocks SET coinbase_hex = encode('Get Sluicey Yall sluicey.xyz', 'hex') WHERE hash = 'reorged';
    UPDATE captured_blocks SET miner_address = '${viaBTC}' WHERE hash = 'reorged';`);
  const network = await orphanRateDaily(db, { days: 7 });
  const byPool = await orphanRateDaily(db, { days: 7, byPool: true });
  assert.deepEqual(byPool.days, network.days, 'one definition, one snapshot shape');
  const pools = Object.fromEntries(byPool.pools.map(p => [p.pool, p.days.slice(-2).map(d => [d.canonicalBlocks, d.orphanedBlocks])]));
  assert.deepEqual(pools, {
    ViaBTC: [[1, 0], [1, 1]],
    Unknown: [[2, 0], [1, 0]],
    'Sluicey Pool': [[0, 1], [0, 0]],
  }, 'archive attribution preferred over the capture of the same hash');
  assert.deepEqual(byPool.pools.map(p => p.pool), ['Unknown', 'ViaBTC', 'Sluicey Pool']);
});
