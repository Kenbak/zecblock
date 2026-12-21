'use strict';
// Matched post-quantum vs legacy spend cohorts (/v1/quantum/stats
// network.cost.spendCohorts) against a real PostgreSQL.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { spendCohorts, cohortSide, NU8_HEIGHT } = require('../api/lib/post-quantum-network');

const DAY = 86_400;
const NOW = Date.parse('2026-12-21T12:00:00Z') / 1000;
const NU8 = NU8_HEIGHT.mainnet;

const SCHEMA = `
  CREATE TABLE blocks(height bigint PRIMARY KEY, hash text NOT NULL);
  CREATE TABLE transactions(txid text, block_height bigint, block_hash text, block_time bigint,
    is_coinbase boolean DEFAULT false, has_sapling boolean DEFAULT false, has_orchard boolean DEFAULT false,
    has_ironwood boolean DEFAULT false, has_sprout boolean DEFAULT false, size int, fee bigint,
    PRIMARY KEY (txid, block_hash));
  CREATE TABLE transaction_inputs(txid text, vout_index int, PRIMARY KEY (txid, vout_index));
  CREATE TABLE transaction_outputs(txid text, vout_index int, PRIMARY KEY (txid, vout_index));
  CREATE TABLE post_quantum_tx_flows(height bigint, block_hash text, txid text, flow text, tx_index int, with_shielded boolean,
    PRIMARY KEY (height, block_hash, txid));`;

async function withDatabase(fn) {
  const connection = process.env.TEST_ACTIVITY_DATABASE_URL;
  const admin = new Pool(connection ? { connectionString: connection } : { host: '/tmp', database: 'postgres' });
  const name = `pq_spend_cohorts_${process.pid}_${Date.now()}`;
  let db;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    const url = connection ? new URL(connection) : null; if (url) url.pathname = `/${name}`;
    db = new Pool({ ...(url ? { connectionString: url.toString() } : { host: '/tmp', database: name }), max: 1 });
    await db.query(SCHEMA);
    await fn(db);
  } finally {
    if (db) await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`).catch(() => {});
    await admin.end();
  }
}

let seq = 0;
async function tx(db, { height = NU8 + 10, hash = `h${height}`, time = NOW - DAY, ins = 1, outs = 1, size, fee, flow, ...flags }) {
  const txid = `tx${++seq}`;
  await db.query('INSERT INTO blocks VALUES ($1,$2) ON CONFLICT DO NOTHING', [height, hash]);
  await db.query(`INSERT INTO transactions (txid, block_height, block_hash, block_time, is_coinbase, has_sapling, size, fee)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [txid, height, hash, time, !!flags.coinbase, !!flags.sapling, size, fee]);
  for (let i = 0; i < ins; i++) await db.query('INSERT INTO transaction_inputs VALUES ($1,$2)', [txid, i]);
  for (let i = 0; i < outs; i++) await db.query('INSERT INTO transaction_outputs VALUES ($1,$2)', [txid, i]);
  if (flow) await db.query('INSERT INTO post_quantum_tx_flows VALUES ($1,$2,$3,$4,0,false)', [height, flow.hash ?? hash, txid, flow.kind]);
  return txid;
}

test('a cohort side below the minimum sample has counts but no figures', () => {
  const side = cohortSide({ n: 19, known: 18, size_p: [1, 2, 3], fee_p: ['1', '2', '3'], fee_per_byte: '1.5' });
  assert.deepEqual(side, { transactions: 19, unknownFee: 1, sizeBytes: null, feeZat: null, feePerByteZat: null });
  assert.deepEqual(cohortSide(undefined), { transactions: 0, unknownFee: 0, sizeBytes: null, feeZat: null, feePerByteZat: null });
});

test('post-quantum and legacy spends are matched by shape, network upgrade and canonical chain', () => withDatabase(async (db) => {
  // 25 post-quantum spends (a Bonsai coin spent), one with an unknown fee.
  for (let i = 0; i < 25; i++) {
    await tx(db, { size: 8000 + i, fee: i === 0 ? null : 20000, flow: { kind: i % 2 ? 'within' : 'out' } });
  }
  // 30 legacy spends, 1 input and 2 outputs. One sends into a Bonsai address:
  // that is a legacy spend (nothing post-quantum is spent).
  for (let i = 0; i < 30; i++) await tx(db, { outs: 2, size: 240, fee: 10000, flow: i === 0 ? { kind: 'into' } : undefined });

  // None of these count.
  await tx(db, { ins: 2, size: 400, fee: 1 });                                   // two inputs
  await tx(db, { outs: 3, size: 400, fee: 1 });                                  // three outputs
  await tx(db, { size: 400, fee: 1, sapling: true });                            // shielded part
  await tx(db, { size: 400, fee: 1, coinbase: true });                           // coinbase
  await tx(db, { height: NU8 - 1, size: 400, fee: 1 });                          // before NU8
  await tx(db, { time: NOW - 40 * DAY, size: 400, fee: 1 });                     // outside the window
  await tx(db, { height: NU8 + 99, hash: 'orphan', size: 400, fee: 1 });         // not canonical
  await db.query("UPDATE blocks SET hash = 'canonical' WHERE height = $1", [NU8 + 99]);
  // A Bonsai spend whose flow row is from a replaced block is not a post-quantum spend.
  await tx(db, { height: NU8 + 50, size: 8100, fee: 20000, flow: { kind: 'out', hash: 'old' } });

  const c = await spendCohorts(db, NOW, { network: 'mainnet' });
  assert.equal(c.fromHeight, NU8);
  assert.equal(c.from, '2026-11-21');
  assert.deepEqual(c.definition, { inputs: 1, outputs: [1, 2], transparentOnly: true });

  assert.equal(c.postQuantum.transactions, 25);
  assert.equal(c.postQuantum.unknownFee, 1);
  assert.deepEqual(c.postQuantum.sizeBytes, { p10: 8002, median: 8012, p90: 8022 });
  assert.deepEqual(c.postQuantum.feeZat, { p10: '20000', median: '20000', p90: '20000' });
  assert.ok(c.postQuantum.feePerByteZat > 2.4 && c.postQuantum.feePerByteZat < 2.6);

  assert.equal(c.legacy.transactions, 31, '30 legacy spends plus the replaced-block Bonsai spend');
  assert.equal(c.legacy.unknownFee, 0);
  assert.deepEqual(c.legacy.sizeBytes, { p10: 240, median: 240, p90: 240 });
  assert.equal(c.legacy.feeZat.median, '10000');
  assert.equal(c.legacy.feePerByteZat, 41.67);

  // Other networks have no NU8 bound but keep the day window.
  const other = await spendCohorts(db, NOW, { network: 'crosslink' });
  assert.equal(other.fromHeight, null);
  assert.equal(other.legacy.transactions, 32, 'the pre-NU8 spend counts without an NU8 bound');
}));

test('cohorts are cached per pool, refreshed one at a time and kept on failure', async () => {
  const { cachedSpendCohorts } = require('../api/lib/post-quantum-network');
  const db = {};
  let calls = 0, fail = false, release;
  const load = () => { calls++; return fail ? Promise.reject(new Error('boom')) : new Promise((r) => { release = r; }); };
  const opts = (o = {}) => ({ load, ttlMs: 1000, firstWaitMs: 20, ...o });

  // First call: nothing cached, the load is slow, so the caller gets null after the wait.
  assert.equal(await cachedSpendCohorts(db, NOW, opts()), null);
  // A second caller during the same load does not start another query.
  assert.equal(await cachedSpendCohorts(db, NOW, opts()), null);
  assert.equal(calls, 1);
  release({ v: 1 }); await new Promise((r) => setImmediate(r));
  assert.deepEqual(await cachedSpendCohorts(db, NOW, opts()), { v: 1 });
  assert.equal(calls, 1, 'fresh value is served from cache');

  // Expired: the old value is served at once while one refresh runs.
  assert.deepEqual(await cachedSpendCohorts(db, NOW, opts({ ttlMs: 0 })), { v: 1 });
  assert.deepEqual(await cachedSpendCohorts(db, NOW, opts({ ttlMs: 0 })), { v: 1 });
  assert.equal(calls, 2);
  release({ v: 2 }); await new Promise((r) => setImmediate(r));
  assert.deepEqual(await cachedSpendCohorts(db, NOW, opts()), { v: 2 });

  // A failed refresh keeps the last good value.
  fail = true;
  const error = console.error; console.error = () => {};
  try {
    assert.deepEqual(await cachedSpendCohorts(db, NOW, opts({ ttlMs: 0 })), { v: 2 });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(await cachedSpendCohorts(db, NOW, opts()), { v: 2 });
  } finally { console.error = error; }

  // A fast first load is awaited rather than returning null.
  assert.deepEqual(await cachedSpendCohorts({}, NOW, { load: async () => ({ v: 'fast' }) }), { v: 'fast' });
});
