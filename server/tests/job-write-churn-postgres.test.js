'use strict';
// Jobs must not rewrite rows that did not change. Real PostgreSQL, disposable schema.
const test = require('node:test');
const assert = require('node:assert/strict');
const { replaceAmountStats, isSwapStored } = require('../lib/swap-amount-stats');
const { fillSignalPrices } = require('../lib/signal-prices');

const url = process.env.TEST_JOB_CHURN_DATABASE_URL || process.env.ADDRESS_TEST_DATABASE_URL;

async function withSchema(fn) {
  const { Client } = require('pg');
  const db = new Client({ connectionString: url });
  await db.connect();
  const schema = `churn_${process.pid}_${Date.now()}`;
  try {
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path TO ${schema}`);
    await fn(db);
  } finally {
    await db.query(`DROP SCHEMA ${schema} CASCADE`).catch(() => {});
    await db.end();
  }
}

test('amount stats replace one day and leave equal rows and other days alone', { skip: !url }, () => withSchema(async (db) => {
  await db.query(`CREATE TABLE swap_amount_stats_daily (date date NOT NULL, source_chain text NOT NULL, source_token text NOT NULL,
    amount_bucket numeric NOT NULL, swap_count int NOT NULL, total_volume_usd numeric,
    PRIMARY KEY (date, source_chain, source_token, amount_bucket))`);
  const all = async () => (await db.query(`SELECT date::text, source_chain c, source_token t, amount_bucket::text b, swap_count n, total_volume_usd::text u, xmin::text || '/' || xmax::text x FROM swap_amount_stats_daily ORDER BY 1,2,3,4`)).rows;
  const b = (chain, bucket, count, usd) => ({ chain, token: 'ETH', bucket, count, usd });
  assert.deepEqual(await replaceAmountStats(db, '2026-12-21', [b('eth', 9, 1, 1)]), { removed: 0, written: 1 });
  assert.deepEqual(await replaceAmountStats(db, '2026-12-22', [b('eth', 0.5, 3, 10.25), b('eth', 1, 4, 20), b('sol', 1, 5, 30)]), { removed: 0, written: 3 });
  const first = await all();
  assert.deepEqual(await replaceAmountStats(db, '2026-12-22', [b('eth', 0.5, 3, 10.25), b('eth', 1, 4, 20), b('sol', 1, 5, 30)]), { removed: 0, written: 0 });
  assert.deepEqual(await all(), first, 'an identical run writes nothing');
  // One changed, one gone, one new, and a duplicate bucket where the last wins.
  assert.deepEqual(await replaceAmountStats(db, '2026-12-22', [b('eth', 0.5, 3, 10.25), b('eth', 1, 6, 21), b('btc', 2, 3, 1), b('btc', 2, 7, 9)]), { removed: 1, written: 2 });
  assert.deepEqual((await all()).map(({ x, ...r }) => Object.values(r).join(' ')), [
    '2026-12-21 eth ETH 9 1 1', '2026-12-22 btc ETH 2 7 9', '2026-12-22 eth ETH 0.5 3 10.25', '2026-12-22 eth ETH 1 6 21']);
  assert.deepEqual(await replaceAmountStats(db, '2026-12-22', []), { removed: 3, written: 0 });
}));

test('a stored swap is recognised only when the upsert would change nothing', { skip: !url }, () => withSchema(async (db) => {
  await db.query(`CREATE TABLE cross_chain_swaps (deposit_address text PRIMARY KEY, status text, source_tx_hashes text[], dest_tx_hashes text[],
    near_tx_hashes text[], zec_txid text, matched boolean, raw_origin_asset text, raw_dest_asset text);
    INSERT INTO cross_chain_swaps VALUES ('a','SUCCESS','{s}','{d}',NULL,'tx',true,'o',NULL), ('b','PROCESSING',NULL,NULL,NULL,NULL,false,NULL,NULL)`);
  const a = { deposit_address: 'a', status: 'SUCCESS', source_tx_hashes: ['s'], dest_tx_hashes: ['d'], near_tx_hashes: null, zec_txid: 'tx', raw_origin_asset: 'o' };
  assert.equal(await isSwapStored(db, a, true), true);
  assert.equal(await isSwapStored(db, a, false), true, 'a match is never undone');
  assert.equal(await isSwapStored(db, { ...a, zec_txid: null, raw_origin_asset: undefined }, true), true, 'missing values keep the stored ones');
  for (const change of [{ status: 'REFUNDED' }, { dest_tx_hashes: ['d', 'e'] }, { near_tx_hashes: ['n'] }, { zec_txid: 'other' }, { raw_dest_asset: 'z' }, { deposit_address: 'new' }]) {
    assert.equal(await isSwapStored(db, { ...a, ...change }, true), false, JSON.stringify(change));
  }
  const b = { deposit_address: 'b', status: 'PROCESSING', source_tx_hashes: null, dest_tx_hashes: null, near_tx_hashes: null };
  assert.equal(await isSwapStored(db, b, false), true);
  assert.equal(await isSwapStored(db, b, true), false);
}));

test('signal prices are filled once the day has closed and never overwritten', { skip: !url }, () => withSchema(async (db) => {
  await db.query(`CREATE TABLE trading_signals (signal_date date, price_usd numeric);
    CREATE TABLE zec_price_daily (date date, price_usd numeric);
    INSERT INTO trading_signals VALUES ('2026-12-20', NULL), ('2026-12-21', 5), ('2026-12-22', NULL);
    INSERT INTO zec_price_daily VALUES ('2026-12-20', 679.9), ('2026-12-21', 667.3)`);
  assert.equal(await fillSignalPrices(db), 1, 'works without the V3 table');
  assert.equal(await fillSignalPrices(db), 0);
  assert.deepEqual((await db.query('SELECT price_usd::text p FROM trading_signals ORDER BY signal_date')).rows.map((r) => r.p), ['679.9', '5', null]);
}));
