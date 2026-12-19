'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const fs = require('node:fs');
const path = require('node:path');
const { readExposureBreakdown, readLatestExposureBreakdown, readBonsaiTxRate, readExposedMovesDaily, shapeTxRate } = require('../api/lib/quantum-exposure');
const { snapshotExposure } = require('../lib/quantum-exposure-snapshot');
const MIGRATION_062 = fs.readFileSync(path.join(__dirname, '../deploy/migrations/062_quantum_exposure_daily.sql'), 'utf8');

const DAY = 86400;
const YEAR = 365.25 * DAY;
const NOW = Date.parse('2026-12-16T12:00:00Z') / 1000;

const SCHEMA = `
  CREATE TABLE blocks(height int PRIMARY KEY, hash text, "timestamp" bigint, transaction_count int);
  CREATE TABLE transactions(txid text PRIMARY KEY, block_height int, block_hash text, block_time bigint);
  CREATE TABLE addresses(address text PRIMARY KEY, balance bigint, total_sent bigint, last_seen bigint);
  CREATE TABLE address_labels(address text PRIMARY KEY, label text, category text);
  CREATE TABLE transparent_key_exposures(txid text, vout_index int, script_type text, derived_address text);
  CREATE TABLE transaction_outputs(txid text, vout_index int, address text, value bigint, spent boolean NOT NULL DEFAULT false);
  CREATE TABLE transaction_inputs(txid text, prev_txid text, prev_vout int);`;

async function withDatabase(fn) {
  const connection = process.env.TEST_ACTIVITY_DATABASE_URL;
  const admin = new Pool(connection ? { connectionString: connection } : { host: '/tmp', database: 'postgres' });
  const name = `quantum_exposure_${process.pid}_${Date.now()}`;
  let db;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    const url = connection ? new URL(connection) : null; if (url) url.pathname = `/${name}`;
    db = new Pool({ ...(url ? { connectionString: url.toString() } : { host: '/tmp', database: name }), max: 3 });
    await db.query(SCHEMA);
    await fn(db);
  } finally {
    if (db) await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`).catch(() => {});
    await admin.end();
  }
}

test('exposed balance splits by holder and by coin age; hidden-key, empty and Bonsai addresses are left out', () => withDatabase(async (db) => {
  await db.query(`INSERT INTO addresses VALUES
    ('t1exchange', 500, 10, $1),             -- spent, labelled exchange, active this year
    ('t1pool', 300, 5, $2),                  -- spent, mining pool, idle 2 years
    ('t1wallet', 200, 0, $3),                -- never spent but key published in a script, other label, idle 4 years
    ('t1old', 100, 1, $4),                   -- spent, unlabelled, idle 8 years
    ('t1hidden', 9999, 0, $1),               -- never spent, no published key: not exposed
    ('t1empty', 0, 50, $1),                  -- exposed but empty
    ('tu1bonsai', 777, 3, $1)                -- post-quantum: never counted`,
    [NOW - 10 * DAY, NOW - 2 * YEAR, NOW - 4 * YEAR, NOW - 8 * YEAR]);
  await db.query(`INSERT INTO address_labels VALUES ('t1exchange','Ex','exchange'), ('t1pool','Pool','mining'), ('t1wallet','Svc','payments')`);
  await db.query(`INSERT INTO transparent_key_exposures VALUES ('k1', 0, 'pubkeyhash', 't1wallet')`);
  // Unspent pay-to-pubkey output from 9 years ago, and a spent one.
  await db.query(`INSERT INTO transactions VALUES ('p2pk', 10, 'h10', $1), ('p2pk2', 11, 'h11', $1)`, [NOW - 9 * YEAR]);
  await db.query(`INSERT INTO transparent_key_exposures VALUES ('p2pk', 0, 'pubkey', NULL), ('p2pk2', 0, 'pubkey', NULL)`);
  await db.query(`INSERT INTO transaction_outputs VALUES ('p2pk', 0, NULL, 1000), ('p2pk2', 0, NULL, 4000)`);
  await db.query(`INSERT INTO transaction_inputs VALUES ('spender', 'p2pk2', 0)`);
  // The exchange address was active 10 days ago, but 400 of its 500 is a coin
  // received 6 years ago: idle time is the coin's age, not the address's last
  // activity. Its spent coin is ignored. Addresses without indexed coins fall
  // back to their last activity, so the bands still sum to the total.
  await db.query(`INSERT INTO transactions VALUES ('old', 20, 'h20', $1), ('new', 21, 'h21', $2)`, [NOW - 6 * YEAR, NOW - 10 * DAY]);
  await db.query(`INSERT INTO transaction_outputs VALUES ('old', 0, 't1exchange', 400, false), ('new', 0, 't1exchange', 100, false), ('new', 1, 't1exchange', 999, true)`);

  const r = await readExposureBreakdown(db, { now: NOW });
  assert.equal(r.totalZat, '2100');
  const entity = Object.fromEntries(r.byEntity.map((e) => [e.key, [e.addresses, e.outputs, e.zat]]));
  assert.deepEqual(entity, { exchange: [1, 0, '500'], mining: [1, 0, '300'], other: [1, 0, '200'], unlabelled: [1, 1, '1100'] });
  assert.equal(r.idleBasis, 'coin_age');
  const idle = Object.fromEntries(r.byIdle.map((e) => [e.key, [e.coins, e.outputs, e.zat]]));
  assert.deepEqual(idle, { lt1y: [1, 0, '100'], '1to3y': [0, 0, '300'], '3to5y': [0, 0, '200'], '5yPlus': [1, 1, '1500'] });
  assert.equal(r.byIdle.reduce((sum, b) => sum + BigInt(b.zat), 0n), BigInt(r.totalZat));
}));

test('Bonsai transaction rate counts summarised canonical blocks per UTC day; missing table means no history', () => withDatabase(async (db) => {
  assert.deepEqual(await readBonsaiTxRate(db), { daily: [], exposure: [], exposedMoves: [] });
  await db.query(`CREATE TABLE post_quantum_flow_blocks(height int, block_hash text, block_time bigint, bonsai_txs int, bonsai_bytes bigint, bonsai_fees_zat bigint)`);
  const d1 = Date.parse('2026-12-15T10:00:00Z') / 1000;
  const d2 = Date.parse('2026-12-16T10:00:00Z') / 1000;
  await db.query(`INSERT INTO blocks VALUES (1,'a',$1,10), (2,'b',$1,30), (3,'c',$2,20), (4,'d',$2,99)`, [d1, d2]);
  await db.query(`INSERT INTO post_quantum_flow_blocks VALUES (1,'a',$1,1,0,0), (2,'b',$1,3,0,0), (3,'c',$2,5,0,0), (3,'orphan',$2,50,0,0)`, [d1, d2]);
  // Block 2's reward went to a Bonsai address: it is in bonsai_txs but is not a user transaction.
  await db.query(`ALTER TABLE transactions ADD COLUMN is_coinbase boolean NOT NULL DEFAULT false, ADD COLUMN has_bonsai boolean NOT NULL DEFAULT false`);
  await db.query(`INSERT INTO transactions(txid, block_height, block_hash, block_time, is_coinbase, has_bonsai) VALUES
    ('cb1', 1, 'a', $1, true, false), ('cb2', 2, 'b', $1, true, true), ('cb3', 3, 'c', $2, true, false)`, [d1, d2]);
  const { daily } = await readBonsaiTxRate(db);
  // Block rewards are left out of both sides: one per block in the total, the Bonsai one in the count.
  // Block 4 has no summary row yet and the orphaned summary row has no canonical block.
  assert.deepEqual(daily.map((d) => [d.date, d.blocks, d.transactions, d.bonsaiTransactions]),
    [['2026-12-15', 2, 38, 3], ['2026-12-16', 1, 19, 5]]);
  assert.equal(daily[0].pct, (3 / 38) * 100);
  assert.equal(daily[1].pct, (5 / 19) * 100);
}));

test('legacy moves into Bonsai group by UTC day of the canonical block, with the exposed-key part', () => withDatabase(async (db) => {
  await db.query(`CREATE TABLE post_quantum_legacy_sources(height int, block_hash text, address text, amount_zat bigint, key_was_exposed boolean)`);
  assert.deepEqual(await readExposedMovesDaily(db), []);
  const d1 = Date.parse('2026-12-17T03:40:00Z') / 1000;
  const d2 = Date.parse('2026-12-18T23:59:00Z') / 1000;
  await db.query(`INSERT INTO blocks VALUES (1,'a',$1,2), (2,'b',$1,2), (3,'c',$2,2)`, [d1, d2]);
  await db.query(`INSERT INTO post_quantum_legacy_sources VALUES
    (1,'a','t1x',1000,true), (1,'a','t1y',500,false), (2,'b','t1x',250,true),
    (3,'c','t1z',90000000000,false),
    (3,'orphan','t1x',777,true)`);
  // The orphaned row has no canonical block; t1x counts once on its day.
  assert.deepEqual(await readExposedMovesDaily(db), [
    { date: '2026-12-17', movedZat: '1750', fromExposedZat: '1250', addresses: 2, exposedAddresses: 1 },
    { date: '2026-12-18', movedZat: '90000000000', fromExposedZat: '0', addresses: 1, exposedAddresses: 0 },
  ]);
  // A row still waiting for its amount (before migration 059's rebuild) withholds the series.
  await db.query(`INSERT INTO post_quantum_legacy_sources VALUES (3,'c','t1w',NULL,NULL)`);
  assert.equal(await readExposedMovesDaily(db), null);
  assert.equal((await readBonsaiTxRate(db)).exposedMoves, null);
}));

test('a day without transactions has no rate rather than zero', () => {
  assert.equal(shapeTxRate([{ date: '2026-12-16', transactions: '0', bonsai_transactions: '0', blocks: 1 }])[0].pct, null);
});

test('migration 062 snapshot keeps one row per UTC day, replaced by later runs that day', () => withDatabase(async (db) => {
  assert.equal(await readLatestExposureBreakdown(db), null); // before migration 062
  await db.query(MIGRATION_062);
  await db.query(MIGRATION_062); // repeatable
  assert.equal(await readLatestExposureBreakdown(db), null); // before the first snapshot
  await db.query(`INSERT INTO blocks VALUES (100, 'h', 0, 1)`);
  await db.query(`INSERT INTO addresses VALUES ('t1a', 500, 1, $1), ('t1b', 300, 1, $2)`, [NOW - DAY, NOW - 6 * YEAR]);
  await db.query(`INSERT INTO address_labels VALUES ('t1a', 'Ex', 'exchange')`);
  await snapshotExposure(db, { now: NOW });
  await db.query(`UPDATE addresses SET balance = 100 WHERE address = 't1a'`);
  await db.query(`INSERT INTO blocks VALUES (101, 'i', 0, 1)`);
  const later = await snapshotExposure(db, { now: NOW + 3600 });
  assert.equal(later.exposedZat, '400');
  await snapshotExposure(db, { now: NOW + DAY });
  const latest = await readLatestExposureBreakdown(db);
  assert.equal(latest.source, 'snapshot');
  assert.equal(latest.totalZat, '400');
  assert.equal(latest.height, 101);
  assert.deepEqual(latest.byIdle.map((b) => [b.key, b.zat]), [['lt1y', '100'], ['1to3y', '0'], ['3to5y', '0'], ['5yPlus', '300']]);
  const { exposure } = await readBonsaiTxRate(db);
  assert.deepEqual(exposure.map((d) => [d.date, d.height, d.exposedZat, d.addresses, d.exchangeZat, d.idle5yZat]),
    [['2026-12-16', 101, '400', 2, '100', '300'], ['2026-12-17', 101, '400', 2, '100', '300']]);
}));
