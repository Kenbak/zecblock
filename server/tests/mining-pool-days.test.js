'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const express = require('express');
const { summarizeDay, allTimePoolRows } = require('../api/lib/mining-pool-days');
const { backfill } = require('../scripts/backfill-mining-pool-details');
const { POOL_BY_ADDRESS, POOL_BY_TAG } = require('../api/mining-pools');
const databaseUrl = process.env.TEST_ANALYTICS_DATABASE_URL || process.env.TEST_UTXO_DATABASE_URL;
const migration = fs.readFileSync(path.join(__dirname, '../deploy/migrations/067_mining_pool_details.sql'), 'utf8');
const DAY = 86400, GENESIS = Date.parse('2026-12-01T00:00:00Z') / 1000;
const [paid] = Object.keys(POOL_BY_ADDRESS).filter(a => !POOL_BY_ADDRESS[a].isFundingStream && POOL_BY_ADDRESS[a].name);
const hex = text => Buffer.from(text).toString('hex');

test('a day keeps pool payouts and tags apart and merges unattributed blocks without an address', () => {
  const row = (miner_address, pool_tag, block_count, fees, first, last) => ({ miner_address, pool_tag, block_count, total_fees_zat: fees, first_block_ts: first, last_block_ts: last });
  const { counts, details } = summarizeDay([
    row(paid, null, 3, '9007199254740993', '10', '30'), row('someone', 'supapool', 1, '5', '20', '20'),
    row('nobody', null, 2, '7', '5', '40'), row(null, null, 1, null, '1', '1'),
  ]);
  assert.deepEqual(counts, { [POOL_BY_ADDRESS[paid].name]: 3, [POOL_BY_TAG.supapool.name]: 1, Unknown: 3 });
  assert.deepEqual(details, [
    { address: paid, tag: null, blocks: 3, fees_zat: '9007199254740993', first_ts: 10, last_ts: 30 },
    { address: 'someone', tag: 'supapool', blocks: 1, fees_zat: '5', first_ts: 20, last_ts: 20 },
    { address: null, tag: null, blocks: 3, fees_zat: '7', first_ts: 1, last_ts: 40 },
  ]);
});

test('without the column all-time reads fall back to blocks', async () => {
  const calls = [];
  assert.equal(await allTimePoolRows({ query: async sql => { calls.push(sql); return { rows: [{ available: false }] }; } }), null);
  assert.equal(calls.length, 1);
});

async function get(client, endpoint) {
  const app = express(), queries = [];
  app.locals.pool = { query: (sql, params) => { queries.push(sql); return client.query(sql, params); } };
  app.use(require('../api/routes/mining'));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/mining/${endpoint}?period=all`);
    assert.equal(res.status, 200);
    const { generatedAt, ...body } = await res.json();
    return { body, scanned: queries.some(sql => /FROM blocks\s+GROUP BY/.test(sql)) };
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}

test('stored days plus live blocks equal a full scan, and any gap returns to it', { skip: !databaseUrl }, async () => {
  const { Client } = require('pg'); const c = new Client({ connectionString: databaseUrl }); await c.connect();
  try {
    await c.query(`CREATE TEMP TABLE blocks(height bigint PRIMARY KEY, hash text, timestamp bigint, miner_address text, coinbase_hex text, total_fees bigint);
      CREATE TEMP TABLE analytics_history_daily(date date PRIMARY KEY, anchor_height bigint, anchor_hash text, mining_pool_blocks jsonb, fees jsonb)`);
    // Three finished days and one running day, with a timestamp that steps back.
    const miners = [[paid, ''], [paid, hex('supapool.xyz')], ['finder1', hex('supapool.xyz')], ['solo1', ''], [null, ''], ['finder2', hex('supapool.xyz')]];
    for (let h = 0; h < 48; h++) {
      const [address, tag] = miners[(h * 7) % miners.length];
      await c.query('INSERT INTO blocks VALUES($1,$2,$3,$4,$5,$6)', [h, `h${h}`, GENESIS + h * 7200 - (h === 12 ? 7300 : 0), address, tag, h * 1000]);
    }
    const full = { dist: await get(c, 'pool-distribution'), rank: await get(c, 'pool-ranking') };
    assert.ok(full.dist.scanned && full.rank.scanned);
    assert.equal(full.dist.body.totalBlocks, 48);

    await c.query(migration.replace(/^BEGIN;|^COMMIT;|^SET LOCAL.*$/gm, '').replaceAll('public.', 'pg_temp.'));
    for (let d = 0; d < 3; d++) {
      const rows = (await c.query(`SELECT miner_address, CASE WHEN coinbase_hex <> '' THEN 'supapool' END pool_tag, COUNT(*) block_count, '0' total_fees_zat, 0 first_block_ts, 0 last_block_ts, MAX(height) top
        FROM blocks WHERE timestamp / 86400 = $1 GROUP BY 1, 2`, [GENESIS / DAY + d])).rows;
      const top = Math.max(...rows.map(r => Number(r.top)));
      await c.query(`INSERT INTO analytics_history_daily VALUES('2026-12-01'::date + $1::int, $2::bigint, 'h' || $2::text, $3, $4)`,
        [d, String(top), JSON.stringify(summarizeDay(rows).counts), JSON.stringify({ blockCount: rows.reduce((n, r) => n + Number(r.block_count), 0) })]);
    }
    assert.ok((await get(c, 'pool-ranking')).scanned, 'days without details are not used');

    const options = { writer: c, reader: c, pauseMs: 0, chunkDays: 2 };
    assert.deepEqual(await backfill(options), { pending: 3, written: 0, blockTotalMismatch: [], poolNameMismatch: [] });
    assert.equal((await backfill({ ...options, apply: true })).written, 3);
    assert.equal((await backfill({ ...options, apply: true })).pending, 0);
    for (const [endpoint, expected] of [['pool-distribution', full.dist], ['pool-ranking', full.rank]]) {
      const stored = await get(c, endpoint);
      assert.equal(stored.scanned, false, endpoint);
      assert.deepEqual(stored.body, expected.body, endpoint);
    }

    for (const damage of ["UPDATE analytics_history_daily SET anchor_hash='orphaned' WHERE date='2026-12-02'",
      "DELETE FROM analytics_history_daily WHERE date='2026-12-02'", "DELETE FROM analytics_history_daily WHERE date='2026-12-01'"]) {
      await c.query('BEGIN'); await c.query(damage);
      const result = await get(c, 'pool-ranking');
      assert.ok(result.scanned, damage); assert.deepEqual(result.body, full.rank.body);
      await c.query('ROLLBACK');
    }

    await c.query("UPDATE analytics_history_daily SET mining_pool_details=NULL, fees='{\"blockCount\":99}' WHERE date='2026-12-02'");
    const refused = await backfill({ ...options, apply: true });
    assert.deepEqual([refused.written, refused.blockTotalMismatch], [0, ['2026-12-02']]);
  } finally { await c.end(); }
});
