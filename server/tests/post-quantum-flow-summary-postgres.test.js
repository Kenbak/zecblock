'use strict';
// Post-quantum flow summary (migration 057) against a real PostgreSQL: the
// summary plus live tail must always equal the full live classification,
// across new blocks, a reorg and a classifier version change.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const store = require('../lib/post-quantum-flow-summary');
const { readPostQuantumFlows } = require('../api/lib/post-quantum-flows');

const MIGRATION = ['057_post_quantum_flow_summary.sql', '059_post_quantum_tx_flows.sql']
  .map((f) => fs.readFileSync(path.join(__dirname, '../deploy/migrations', f), 'utf8')).join('\n');
const T0 = Date.parse('2026-12-07T23:59:00Z') / 1000;

async function withDatabase(fn) {
  const connection = process.env.TEST_ACTIVITY_DATABASE_URL;
  const admin = new Pool(connection ? { connectionString: connection } : { host: '/tmp', database: 'postgres' });
  const name = `pq_flow_summary_${process.pid}_${Date.now()}`;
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

const SCHEMA = `CREATE TABLE blocks(height bigint PRIMARY KEY, hash text NOT NULL, timestamp bigint NOT NULL);
  CREATE TABLE transactions(txid text, block_height bigint NOT NULL, block_hash text NOT NULL, block_time bigint NOT NULL,
    is_coinbase boolean DEFAULT false, fee bigint DEFAULT 0, size integer DEFAULT 0, tx_index integer,
    value_balance_sapling bigint DEFAULT 0, value_balance_orchard bigint DEFAULT 0, value_balance_ironwood bigint DEFAULT 0,
    PRIMARY KEY (txid, block_hash));
  CREATE TABLE transaction_inputs(txid text, vout_index int, prev_txid text, prev_vout int, address text, value bigint, PRIMARY KEY(txid, vout_index));
  CREATE TABLE transaction_outputs(txid text, vout_index int, address text, value bigint, script_type text, spent_txid text, PRIMARY KEY(txid, vout_index));
  CREATE INDEX idx_transaction_outputs_bonsai_history ON transaction_outputs (txid) INCLUDE (value, spent_txid) WHERE script_type = 'pq_bonsai';
  CREATE TABLE transparent_key_exposures(txid text, vout_index int, key_index int, derived_address text);`;

let txSeq = 0;
async function block(db, height, hash, txs = []) {
  const time = T0 + height * 25;
  await db.query('INSERT INTO blocks VALUES ($1,$2,$3) ON CONFLICT (height) DO UPDATE SET hash = EXCLUDED.hash', [height, hash, time]);
  const all = [{ coinbase: true, out: [{ addr: 'tmMiner', value: 312500000 }] }, ...txs];
  for (const [index, tx] of all.entries()) {
    const txid = tx.txid ?? `tx${++txSeq}`;
    await db.query(`INSERT INTO transactions (txid, block_height, block_hash, block_time, is_coinbase, fee, size,
      value_balance_sapling, value_balance_orchard, tx_index) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [txid, height, hash, time, !!tx.coinbase, tx.fee ?? 0, tx.size ?? 300, tx.sapling ?? 0, tx.orchard ?? 0, index]);
    for (const [i, input] of (tx.in ?? []).entries()) {
      await db.query('INSERT INTO transaction_inputs VALUES ($1,$2,$3,$4,$5,$6)', [txid, i, input.prev ?? null, 0, input.addr, input.value]);
      if (input.prev) await db.query('UPDATE transaction_outputs SET spent_txid = $1 WHERE txid = $2', [txid, input.prev]);
    }
    for (const [i, o] of (tx.out ?? []).entries()) {
      await db.query('INSERT INTO transaction_outputs VALUES ($1,$2,$3,$4,$5,NULL)',
        [txid, i, o.addr, o.value, o.addr.startsWith('tu') ? 'pq_bonsai' : 'p2pkh']);
    }
  }
}

async function assertMatchesLive(db, label) {
  const summary = await store.readQuantumSummary(db, { window: 200 });
  assert.equal(summary?.status, 'ok', `${label}: summary usable`);
  assert.deepEqual(summary.flows, await readPostQuantumFlows(db), `${label}: summary equals live flows`);
  return summary;
}

test('summary plus live tail equals the live flows through new blocks, a reorg and a rebuild', async () => {
  await withDatabase(async (db) => {
    await db.query(SCHEMA);
    await db.query(MIGRATION);
    for (let h = 1; h <= 5; h++) await block(db, h, `h${h}`);
    assert.equal(await store.readQuantumSummary(db), null, 'not built yet: caller falls back to live');

    // Before NU8: a run finds no Bonsai coin, writes no coverage, and the API keeps computing live.
    let r = await store.refresh(db);
    assert.equal(r.blocks, 0);
    assert.equal(await store.readQuantumSummary(db), null);

    // Legacy upgrade into Bonsai (block 6, with change) and Bonsai shielded into Orchard (block 7).
    await block(db, 6, 'h6', [{ txid: 'up', fee: 10, in: [{ addr: 'tmA', value: 5000 }, { addr: 'tmB', value: 1000 }],
      out: [{ addr: 'tu1x', value: 4000 }, { addr: 'tmA', value: 1990 }] }]);
    await block(db, 7, 'h7', [{ txid: 'sh', fee: 15, orchard: -3985, in: [{ addr: 'tu1x', value: 4000, prev: 'up' }] }]);
    assert.equal(await store.readQuantumSummary(db), null, 'still live until the job sees the first Bonsai coin');

    // Coverage starts REORG_DEPTH below the first Bonsai coin (clamped at 0): blocks 1-7.
    r = await store.refresh(db);
    assert.equal(r.blocks, 7);
    let s = await assertMatchesLive(db, 'summarised');
    assert.equal(s.coverage.from, 0);
    assert.deepEqual(s.blockSpace.map((b) => b.bonsaiTransactions), [0, 0, 0, 0, 0, 1, 1]);

    // A new block is read live until the next run.
    await block(db, 8, 'h8', [{ txid: 'up0', in: [{ addr: 'tmZ', value: 50 }], out: [{ addr: 'tu1q', value: 50 }] }]);
    s = await assertMatchesLive(db, 'unsummarised block read live');
    assert.equal(s.coverage.liveBlocks, 1);
    r = await store.refresh(db);
    assert.equal(r.blocks, 1);
    s = await assertMatchesLive(db, 'summarised');
    assert.equal(s.coverage.liveBlocks, 0);
    assert.deepEqual(s.flows.totals.fromLegacy, { zat: '4050', transactions: 2 });
    assert.deepEqual(s.flows.byPool.toShielded, { orchard: '3985' });
    assert.equal(s.flows.legacySourceAddresses, 3);
    assert.deepEqual(s.blockSpace.at(-2), { height: 7, transactions: 2, bonsaiTransactions: 1, bytes: 600, bonsaiBytes: 300, feesZat: '15', bonsaiFeesZat: '15' });

    // Reorg replaces block 7: the Bonsai coin goes to Sapling instead, plus a new legacy source.
    await db.query("DELETE FROM transaction_inputs WHERE txid = 'sh'");
    await db.query("UPDATE transaction_outputs SET spent_txid = NULL WHERE txid = 'up'");
    await block(db, 7, 'h7b', [{ txid: 'sh2', fee: 20, sapling: -3980, in: [{ addr: 'tu1x', value: 4000, prev: 'up' }] },
      { txid: 'up2', in: [{ addr: 'tmC', value: 700 }], out: [{ addr: 'tu1y', value: 700 }] }]);
    s = await assertMatchesLive(db, 'after reorg, before refresh');
    assert.deepEqual(s.flows.byPool.toShielded, { sapling: '3980' });
    assert.equal(s.flows.legacySourceAddresses, 4);
    await store.refresh(db);
    s = await assertMatchesLive(db, 'after reorg and refresh');
    const { rows } = await db.query("SELECT count(*)::int AS n FROM post_quantum_flow_blocks WHERE block_hash = 'h7'");
    assert.equal(rows[0].n, 0, 'the orphaned block rows are replaced');

    // A classifier version change starts over from the first Bonsai coin.
    await db.query("UPDATE post_quantum_flow_state SET version = 'old'");
    assert.equal(await store.readQuantumSummary(db), null);
    r = await store.refresh(db);
    assert.equal(r.blocks, 8);
    s = await assertMatchesLive(db, 'after rebuild');
    assert.equal(s.coverage.from, 0);
  });
});

test('too many unsummarised blocks reports building, with block space still exact', async () => {
  await withDatabase(async (db) => {
    await db.query(SCHEMA);
    await db.query(MIGRATION);
    await block(db, 1, 'h1', [{ in: [{ addr: 'tmA', value: 900 }], out: [{ addr: 'tu1x', value: 900 }] }]);
    await store.refresh(db); // coverage from 0, summarised through 1
    for (let h = 2; h <= store.MAX_LIVE_BLOCKS + 2; h++) {
      await block(db, h, `h${h}`, h % 50 === 0 ? [{ in: [{ addr: 'tmB', value: 10 }], out: [{ addr: 'tu1z', value: 10 }] }] : []);
    }
    const s = await store.readQuantumSummary(db, { window: 200 });
    assert.equal(s.status, 'building');
    assert.equal(s.flows, undefined);
    assert.equal(s.blockSpace.length, store.MAX_LIVE_BLOCKS + 2);
    assert.equal(s.blockSpace.reduce((a, b) => a + b.bonsaiTransactions, 0), 4, 'window blocks classified live');
    await store.refresh(db);
    await assertMatchesLive(db, 'caught up');
  });
});

test('refuses to run without the indexer\'s Bonsai indexes (migration 054)', async () => {
  await withDatabase(async (db) => {
    await db.query(SCHEMA);
    await db.query(MIGRATION);
    await db.query('DROP INDEX idx_transaction_outputs_bonsai_history');
    await assert.rejects(store.refresh(db), /apply indexer migration 054/);
  });
});

test('a chain rebuilt below the old tip is still covered: coverage follows the first Bonsai coin', async () => {
  await withDatabase(async (db) => {
    await db.query(SCHEMA);
    await db.query(MIGRATION);
    // A copied chain without Bonsai up to 300; the job runs and finds none.
    for (let h = 1; h <= 300; h++) await block(db, h, `old${h}`);
    await store.refresh(db);
    // The fork rolls back above 200 and re-indexes blocks with Bonsai from 201.
    await db.query('DELETE FROM transactions WHERE block_height > 200');
    await db.query('DELETE FROM blocks WHERE height > 200');
    for (let h = 201; h <= 260; h++) {
      await block(db, h, `fork${h}`, [{ in: [{ addr: `tm${h}`, value: 1000 }], out: [{ addr: 'tu1f', value: 990 }] }]);
    }
    await store.refresh(db);
    const s = await assertMatchesLive(db, 'fork re-indexed below the old tip');
    assert.equal(s.coverage.from, 101);
    assert.equal(s.flows.totals.fromLegacy.transactions, 60);
  });
});

test('per-transaction directions, legacy source amounts and earlier key exposure (migration 059)', async () => {
  await withDatabase(async (db) => {
    await db.query(SCHEMA);
    await db.query(MIGRATION);
    // tmA and tmB move 4,000 into Bonsai; 1,990 comes back to tmA as legacy change.
    await block(db, 1, 'h1', [{ txid: 'up', fee: 10, in: [{ addr: 'tmA', value: 5000 }, { addr: 'tmB', value: 1000 }],
      out: [{ addr: 'tu1x', value: 4000 }, { addr: 'tmA', value: 1990 }] }]);
    // The Bonsai coin is shielded into Orchard.
    await block(db, 2, 'h2', [{ txid: 'sh', fee: 15, orchard: -3985, in: [{ addr: 'tu1x', value: 4000, prev: 'up' }] }]);
    // tmA spent at height 1, so its key was public before this second move.
    await block(db, 3, 'h3', [{ txid: 'up2', in: [{ addr: 'tmA', value: 1990 }], out: [{ addr: 'tu1y', value: 1980 }] }]);
    await store.refresh(db);

    const { rows: flowRows } = await db.query('SELECT txid, flow, with_shielded FROM post_quantum_tx_flows ORDER BY height');
    assert.deepEqual(flowRows, [
      { txid: 'up', flow: 'into', with_shielded: false },
      { txid: 'sh', flow: 'out', with_shielded: true },
      { txid: 'up2', flow: 'into', with_shielded: false },
    ]);

    const { rows: src } = await db.query('SELECT height, address, amount_zat::text AS zat, key_was_exposed FROM post_quantum_legacy_sources ORDER BY height, address');
    // 4,000 split over 5,000 : 1,000 exactly (largest remainder): 3,333 + 667.
    assert.deepEqual(src, [
      { height: 1, address: 'tmA', zat: '3333', key_was_exposed: false },
      { height: 1, address: 'tmB', zat: '667', key_was_exposed: false },
      { height: 3, address: 'tmA', zat: '1980', key_was_exposed: true },
    ]);

    // A key revealed in an earlier output script also counts as exposed.
    await db.query("INSERT INTO transparent_key_exposures VALUES ('up', 1, 0, 'tmK')");
    await block(db, 4, 'h4', [{ txid: 'up3', in: [{ addr: 'tmK', value: 700 }], out: [{ addr: 'tu1z', value: 690 }] }]);
    await store.refresh(db);
    const { rows: k } = await db.query("SELECT key_was_exposed FROM post_quantum_legacy_sources WHERE address = 'tmK'");
    assert.deepEqual(k, [{ key_was_exposed: true }]);
  });
});
