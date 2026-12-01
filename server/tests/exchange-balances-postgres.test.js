'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const bal = require('../lib/exchange-balances');
const { loadLabels } = require('../lib/exchange-flows');

const DAY = 86400;
const D0 = Date.parse('2026-11-20T00:00:00Z') / 1000;
const KRAKEN = 't1KrakenHotWa11etxxxxxxxxxxxxxxxxx', KRAKEN_COLD = 't1KrakenCo1dWa11etxxxxxxxxxxxxxxxxx';
const OKX = 't3OKXwa11etxxxxxxxxxxxxxxxxxxxxxxxx', HYPER = 't1HyperunitHotWa11etxxxxxxxxxxxxxxx', OTHER = 't1SomeoneE1sexxxxxxxxxxxxxxxxxxxxxx';
const MIGRATION_051 = fs.readFileSync(path.join(__dirname, '../deploy/migrations/051_exchange_balances.sql'), 'utf8');
const SCHEMA = `CREATE TABLE blocks(height bigint PRIMARY KEY, hash text, timestamp bigint);
  CREATE TABLE transactions(txid text PRIMARY KEY, block_height bigint, block_hash text, block_time bigint);
  CREATE TABLE address_transactions(address text NOT NULL, txid text NOT NULL, block_height integer NOT NULL, tx_index integer NOT NULL DEFAULT 0,
    block_time bigint, is_input boolean DEFAULT false, is_output boolean DEFAULT false, value_in bigint DEFAULT 0, value_out bigint DEFAULT 0,
    PRIMARY KEY (address, block_height, tx_index, txid));
  CREATE TABLE address_labels(address text PRIMARY KEY, label text, category text);`;

async function withDatabase(fn) {
  const connection = process.env.TEST_ACTIVITY_DATABASE_URL;
  const admin = new Pool(connection ? { connectionString: connection } : { host: '/tmp', database: 'postgres' });
  const name = `xf_balances_${process.pid}_${Date.now()}`;
  let db;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    const url = connection ? new URL(connection) : null; if (url) url.pathname = `/${name}`;
    db = new Pool({ ...(url ? { connectionString: url.toString() } : { host: '/tmp', database: name }), max: 3 });
    await fn(db);
  } finally {
    if (db) await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`).catch(() => {});
    await admin.end();
  }
}

const txid = n => n.toString(16).padStart(64, '0');
let next = 1;
/** One block at `time` holding one transaction that moves `legs` ([address, received, spent]). */
async function block(db, height, time, legs, hash = `h${height}`) {
  await db.query('INSERT INTO blocks VALUES ($1, $2, $3) ON CONFLICT (height) DO UPDATE SET hash = EXCLUDED.hash, timestamp = EXCLUDED.timestamp', [height, hash, time]);
  if (!legs.length) return null;
  const id = txid(next++);
  await db.query('INSERT INTO transactions VALUES ($1, $2, $3, $4)', [id, height, hash, time]);
  for (const [address, received, spent] of legs) {
    await db.query(`INSERT INTO address_transactions (address, txid, block_height, block_time, is_input, is_output, value_in, value_out)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [address, id, height, time, spent > 0, received > 0, spent, received]);
  }
  return id;
}

const liveBalance = async (db, addresses) => BigInt((await db.query(`SELECT COALESCE(sum(at.value_out - at.value_in), 0)::text AS z
  FROM address_transactions at JOIN transactions t ON t.txid = at.txid AND t.block_height = at.block_height
  JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash WHERE at.address = ANY($1::text[])`, [addresses])).rows[0].z);

test('exchange balances: build, incremental, reorg, label change and reader', async () => {
  await withDatabase(async db => {
    await db.query(SCHEMA);
    await db.query(`INSERT INTO address_labels VALUES ($1, 'Kraken Hot Wallet', 'exchange'), ($2, 'Kraken Cold Wallet', 'exchange'),
      ($3, 'Hyperunit Hot Wallet', 'exchange')`, [KRAKEN, KRAKEN_COLD, HYPER]);
    const c = await db.connect();
    try {
      let labels = await loadLabels(c);
      // Before migration 051: the job skips, the reader is 503 not-built.
      assert.equal((await bal.refreshBalances(c, { labels })).action, 'not-built');
      await assert.rejects(bal.exchangeBalances(db, {}, { now: (D0 + 3 * DAY) * 1000 }), e => e.status === 503 && e.reason === 'not-built');
      await db.query(MIGRATION_051);

      let h = 1;
      await block(db, h++, D0 + 100, [[KRAKEN, 1000, 0], [OTHER, 0, 1000]]); // deposit 1000
      await block(db, h++, D0 + 200, [[KRAKEN, 300, 1000], [KRAKEN_COLD, 700, 0]]); // internal move with change: net 0
      await block(db, h++, D0 + DAY + 50, [[KRAKEN, 0, 300], [OTHER, 250, 0]]); // withdrawal 250, fee 50 (Kraken -300)
      await block(db, h++, D0 + DAY + 60, [[HYPER, 500, 0]]);
      await block(db, h++, D0 + DAY + 70, [[OKX, 400, 0]]); // unlabelled for now
      let r = await bal.refreshBalances(c, { labels });
      assert.equal(r.action, 'rebuilt');
      const read = (q = {}) => bal.exchangeBalances(db, { from: '2026-11-19', to: '2026-11-22', ...q }, { now: (D0 + 2 * DAY) * 1000 });
      let out = await read({ entity: 'kraken' });
      assert.deepEqual(out.days.map(d => [d.date, d.coverage, d.balanceZat]), [
        ['2026-11-19', 'complete', '0'], ['2026-11-20', 'complete', '1000'], ['2026-11-21', 'partial', '700'], ['2026-11-22', 'none', null]]);
      assert.equal(BigInt(out.byEntity[0].balanceZat), await liveBalance(db, [KRAKEN, KRAKEN_COLD]), 'equals the live address balance');
      out = await read({ entity: 'exchanges' });
      assert.equal(out.days[2].balanceZat, '700', 'exchanges leaves out Hyperunit');
      out = await read({ entity: 'all' });
      assert.equal(out.days[2].balanceZat, '1200');
      assert.deepEqual([out.status, out.staleReason, out.coverage.throughHeight], ['ok', null, 5]);

      // Incremental: a new day, then a tip reorg replacing that block with a different transaction.
      await block(db, h++, D0 + 2 * DAY + 10, [[KRAKEN, 0, 200], [OTHER, 200, 0]]);
      r = await bal.refreshBalances(c, { labels });
      assert.equal(r.action, 'incremental');
      const day3 = async () => (await bal.exchangeBalances(db, { entity: 'kraken', from: '2026-11-22', to: '2026-11-22' }, { now: (D0 + 2 * DAY) * 1000 })).days[0].balanceZat;
      assert.equal(await day3(), '500');
      await db.query('DELETE FROM address_transactions WHERE block_height = 6');
      await db.query('DELETE FROM transactions WHERE block_height = 6');
      await block(db, 6, D0 + 2 * DAY + 10, [[KRAKEN, 50, 0], [OTHER, 0, 50]], 'h6b');
      r = await bal.refreshBalances(c, { labels });
      assert.equal(await day3(), '750', 'the reorged block replaces the old one');
      // A stale orphan row left in address_transactions never counts: only canonical blocks do.
      await db.query(`INSERT INTO transactions VALUES ($1, 6, 'h6-old', $2)`, [txid(9999), D0 + 2 * DAY + 10]);
      await db.query(`INSERT INTO address_transactions (address, txid, block_height, value_in) VALUES ($1, $2, 6, 999)`, [KRAKEN, txid(9999)]);
      await bal.refreshBalances(c, { labels });
      assert.equal(await day3(), '750');

      // Labels change: readers say stale until the job rebuilds, which adds OKX with its whole past.
      await db.query(`INSERT INTO address_labels VALUES ($1, 'OKX', 'exchange')`, [OKX]);
      out = await read({ entity: 'okx' });
      assert.deepEqual([out.status, out.staleReason, out.byEntity[0].balanceZat], ['stale', 'labels-changed', '0']);
      labels = await loadLabels(c);
      assert.equal((await bal.refreshBalances(c, { labels })).action, 'rebuilt');
      out = await read({ entity: 'okx' });
      assert.deepEqual([out.status, out.days[2].balanceZat], ['ok', '400']);

      // Far behind the tip: stale, values still served.
      for (let i = 0; i < 30; i++) await block(db, h++ + 1, D0 + 2 * DAY + 100 + i, []);
      out = await read({ entity: 'okx' });
      assert.deepEqual([out.status, out.staleReason], ['stale', 'behind-tip']);
    } finally { c.release(); }
  });
});
