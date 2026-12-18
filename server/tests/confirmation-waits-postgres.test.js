'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const fs = require('node:fs');
const path = require('node:path');
const { computeConfirmationWaits, blockCoverage, classifyTransaction } = require('../lib/confirmation-waits-compute');
const { readConfirmationWaits, readTransactionWait, readFirstReceived, parseDays } = require('../api/lib/confirmation-waits');

const MIGRATION_063 = fs.readFileSync(path.join(__dirname, '../deploy/migrations/063_mempool_waits.sql'), 'utf8');
const NOW = Date.parse('2026-12-18T12:00:00Z');
const T0 = NOW - 3_600_000; // recording starts one hour ago
const hash = (n) => n.toString(16).padStart(64, '0');
const txid = (n) => (0xabc000 + n).toString(16).padStart(64, 'f');
const at = (ms) => new Date(ms).toISOString();

const SCHEMA = `
  CREATE TABLE blocks(height bigint PRIMARY KEY, hash text NOT NULL, "timestamp" bigint NOT NULL, transaction_count int);
  CREATE TABLE transactions(txid text PRIMARY KEY, block_height bigint, block_hash text, version int, fee bigint,
    vin_count int, vout_count int, sapling_spend_count int, sapling_output_count int, sprout_joinsplit_count int,
    orchard_actions int, ironwood_actions int, has_sapling boolean, has_orchard boolean, has_sprout boolean,
    has_ironwood boolean, is_coinbase boolean);
  CREATE TABLE block_capture_receipts(observer text, hash text, received_at timestamptz, PRIMARY KEY (observer, hash));`;

async function withDatabase(fn) {
  const connection = process.env.TEST_ACTIVITY_DATABASE_URL;
  const admin = new Pool(connection ? { connectionString: connection } : { host: '/tmp', database: 'postgres' });
  const name = `confirmation_waits_${process.pid}_${Date.now()}`;
  let db;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    const url = connection ? new URL(connection) : null; if (url) url.pathname = `/${name}`;
    db = new Pool({ ...(url ? { connectionString: url.toString() } : { host: '/tmp', database: name }), max: 1 });
    await db.query(SCHEMA);
    await db.query(MIGRATION_063);
    await fn(db);
  } finally {
    if (db) await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`).catch(() => {});
    await admin.end();
  }
}

// Blocks 100..104, received by observer A every 75 s from T0 - 30 s; B 400 ms later.
const SEEN = (h) => T0 - 30_000 + (h - 100) * 75_000;

async function seed(db) {
  for (let h = 99; h <= 104; h++) {
    await db.query('INSERT INTO blocks VALUES ($1,$2,$3,$4)', [h, hash(h), Math.floor(SEEN(h) / 1000) - 5, 2]);
    await db.query('INSERT INTO block_capture_receipts VALUES ($1,$2,$3)', ['local-node', hash(h), at(SEEN(h))]);
    await db.query('INSERT INTO block_capture_receipts VALUES ($1,$2,$3)', ['do-nyc3', hash(h), at(SEEN(h) + 400)]);
    // A partner observer saw every block much earlier; it must not end any wait.
    await db.query('INSERT INTO block_capture_receipts VALUES ($1,$2,$3)', ['ext-sin', hash(h), at(SEEN(h) - 20_000)]);
    await db.query(`INSERT INTO transactions (txid, block_height, block_hash, version, fee, vin_count, vout_count, is_coinbase)
      VALUES ($1,$2,$3,5,0,0,1,true)`, [hash(h).replace(/^0/, 'c'), h, hash(h)]);
  }
  await db.query(`INSERT INTO mempool_observer_sessions (observer, session_id, network, started_at, heartbeat_at)
    VALUES ('local-node','s1','mainnet',$1,$2), ('do-nyc3','s2','mainnet',$1,$2)`, [at(T0), at(NOW - 5_000)]);
  const tx = (n, height, extra = {}) => db.query(`INSERT INTO transactions (txid, block_height, block_hash, version, fee,
      vin_count, vout_count, sapling_spend_count, sapling_output_count, orchard_actions, has_orchard, is_coinbase)
      VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,$8,$9,false)`,
  [txid(n), height, hash(height), extra.version ?? 5, extra.fee ?? 10000, extra.vin ?? 1, extra.vout ?? 2,
    extra.orchard ?? 0, (extra.orchard ?? 0) > 0]);
  const receipt = (observer, n, ms, source, tip, count = 3) => db.query(`INSERT INTO mempool_receipts
      (observer, txid, network, session_id, first_received_at, source, arrival_tip_height, mempool_count)
      VALUES ($1,$2,'mainnet','s1',$3,$4,$5,$6)`, [observer, txid(n), at(ms), source, tip, count]);

  // 1: measured, arrived 5 s after block 101, mined in 102; B saw it 3 s later.
  await tx(1, 102); await receipt('local-node', 1, SEEN(101) + 5_000, 'stream', 101); await receipt('do-nyc3', 1, SEEN(101) + 8_000, 'stream', 101);
  // 2: only a snapshot receipt: censored.
  await tx(2, 102); await receipt('local-node', 2, T0, 'snapshot', 100);
  // 3: never received: unseen.
  await tx(3, 102);
  // 4: received only after its block arrived: unseen.
  await tx(4, 102); await receipt('local-node', 4, SEEN(102) + 1_000, 'stream', 102);
  // 5: recorded with tip already at its height: inconsistent.
  await tx(5, 103); await receipt('local-node', 5, SEEN(103) - 2_000, 'stream', 103);
  // 6..30: measured in block 104, waits 1..25 s, fully shielded v5 orchard, two blocks for even n.
  for (let n = 6; n <= 30; n++) {
    await tx(n, 104, { vin: 0, vout: 0, orchard: 2, fee: n % 3 === 0 ? 400 * 2 : 10000 });
    await receipt('local-node', n, SEEN(104) - (n - 5) * 1_000, 'stream', n % 2 === 0 ? 102 : 103);
  }
  // 31: in block 100, before recording: the block is not covered.
  await tx(31, 100); await receipt('local-node', 31, SEEN(100) - 1_000, 'snapshot', 99);
}

test('blocks are covered only while recording ran from the previous block', () => {
  const sessions = [{ startedAtMs: 1_000, endMs: 10_000 }];
  assert.deepEqual(blockCoverage({ seenAtMs: 5_000, prevSeenAtMs: 2_000 }, sessions), { covered: true, reason: null });
  assert.deepEqual(blockCoverage({ seenAtMs: 5_000, prevSeenAtMs: 500 }, sessions), { covered: false, reason: 'not_watching' });
  assert.deepEqual(blockCoverage({ seenAtMs: 11_000, prevSeenAtMs: 2_000 }, sessions), { covered: false, reason: 'not_watching' });
  assert.deepEqual(blockCoverage({ seenAtMs: null, prevSeenAtMs: 2_000 }, sessions), { covered: false, reason: 'block_not_seen' });
});

test('transactions keep their earliest live arrival; snapshots never measure a wait', () => {
  const block = { height: 10, seenAtMs: 100_000 };
  assert.equal(classifyTransaction(block, []).status, 'unseen');
  assert.equal(classifyTransaction(block, [{ observer: 'a', receivedAtMs: 1, source: 'snapshot', tipHeight: 8 }]).status, 'censored');
  const m = classifyTransaction(block, [
    { observer: 'b', receivedAtMs: 92_000, source: 'stream', tipHeight: 9, mempoolCount: 4 },
    { observer: 'a', receivedAtMs: 90_000, source: 'stream', tipHeight: 8, mempoolCount: 2 },
  ]);
  assert.deepEqual(m, { status: 'measured', arrivedAtMs: 90_000, observerCount: 2, spreadMs: 2_000, mempoolCount: 2, waitMs: 10_000, blocksWaited: 2 });
  assert.equal(classifyTransaction(block, [{ observer: 'a', receivedAtMs: 99_000, source: 'stream', tipHeight: 10 }]).status, 'inconsistent');
});

test('days accepts 7 to 90 only', () => {
  assert.equal(parseDays(undefined), 7);
  assert.equal(parseDays('30'), 30);
  for (const bad of ['6', '91', '7.5', 'x', '']) assert.equal(parseDays(bad), null, bad);
});

test('job classifies, uses only recorder observers, survives reorgs and feeds the public reader', () => withDatabase(async (db) => {
  await seed(db);
  const client = await db.connect();
  try {
    const run = await computeConfirmationWaits(client, { network: 'mainnet', now: NOW });
    assert.deepEqual(run.range, { from: 99, to: 104 }); // first run starts 5 min before recording
    assert.equal(run.covered, 3); // 101: recording began after block 100 arrived

    const { rows: blocks } = await client.query('SELECT height, covered, uncovered_reason, observers FROM confirmation_wait_blocks ORDER BY height');
    assert.deepEqual(blocks.map((b) => [Number(b.height), b.covered, b.uncovered_reason, b.observers]),
      [[99, false, 'not_watching', 2], [100, false, 'not_watching', 2], [101, false, 'not_watching', 2], [102, true, null, 2], [103, true, null, 2], [104, true, null, 2]]);

    const rows = Object.fromEntries((await client.query('SELECT * FROM transaction_waits')).rows.map((r) => [r.txid, r]));
    assert.equal(rows[txid(1)].status, 'measured');
    assert.equal(Number(rows[txid(1)].wait_ms), 70_000); // block 102 at our node minus arrival; the partner's earlier receipt is ignored
    assert.equal(rows[txid(1)].blocks_waited, 1);
    assert.equal(rows[txid(1)].observer_count, 2);
    assert.equal(Number(rows[txid(1)].arrival_spread_ms), 3_000);
    assert.equal(rows[txid(1)].kind, 'transparent');
    assert.equal(rows[txid(2)].status, 'censored');
    assert.equal(rows[txid(3)].status, 'unseen');
    assert.equal(rows[txid(4)].status, 'unseen');
    assert.equal(rows[txid(5)].status, 'inconsistent');
    assert.equal(rows[txid(6)].kind, 'fullyShielded');
    assert.equal(rows[txid(31)], undefined, 'uncovered blocks have no transaction rows');
    assert.equal(Object.values(rows).some((r) => r.txid.startsWith('c')), false, 'coinbase excluded');

    assert.deepEqual(await readTransactionWait(client, txid(1)), { status: 'measured', seconds: 70, blocks: 1, observerCount: 2 });
    assert.equal(await readTransactionWait(client, txid(31)), null);
    assert.equal(await readFirstReceived(client, txid(1)), at(SEEN(101) + 5_000));
    assert.equal(await readFirstReceived(client, txid(2)), null, 'snapshot receipts are not arrivals');

    const data = await readConfirmationWaits(client, { network: 'mainnet', days: 7, now: NOW });
    assert.equal(data.ready, false);
    assert.equal(data.completeDays, 0);
    assert.equal(data.totals.overall.transactions, 26);
    assert.deepEqual(data.totals.overall.waitSeconds, { p10: 3, median: 13, p90: 24, p99: null });
    assert.deepEqual(data.totals.overall.nextBlock, { pct: 50, numerator: 13, denominator: 26 });
    assert.equal(data.totals.byKind.fullyShielded.transactions, 25);
    assert.equal(data.totals.byKind.transparent.waitSeconds.median, null, 'sparse groups have no percentiles');
    assert.equal(data.totals.byFeePerAction.from400To4999PerAction.transactions, 9);
    assert.equal(data.totals.byFeePerAction.atLeast5000PerAction.transactions, 17);
    assert.deepEqual(data.coverage.blocks, { total: 6, covered: 3, uncovered: { notWatching: 3, blockNotSeen: 0 } });
    assert.deepEqual(data.coverage.transactions, { measured: 26, unseen: 2, censored: 1, inconsistent: 1, inUncoveredBlocks: 3 });
    assert.equal(data.coverage.observers.recordingNow, 0, 'heartbeat older than a minute relative to the database clock');
    assert.equal(data.points.length, 8);
    assert.equal(data.points.at(-1).partial, true);
    assert.equal(JSON.stringify(data).includes('local-node'), false, 'observer names are never served');

    // Reorg: block 103 replaced. Its rows are recomputed from the new hash.
    await client.query('UPDATE blocks SET hash = $1 WHERE height = 103', [hash(9103)]);
    await client.query('UPDATE transactions SET block_hash = $1 WHERE block_height = 103', [hash(9103)]);
    await client.query("INSERT INTO block_capture_receipts VALUES ('local-node', $1, $2)", [hash(9103), at(SEEN(103) + 2_000)]);
    await computeConfirmationWaits(client, { network: 'mainnet', now: NOW });
    const b103 = (await client.query('SELECT hash FROM confirmation_wait_blocks WHERE height = 103')).rows[0];
    assert.equal(b103.hash, hash(9103));
    assert.equal((await client.query('SELECT status FROM transaction_waits WHERE txid = $1', [txid(5)])).rows[0].status, 'inconsistent');
  } finally {
    client.release();
  }
}));
