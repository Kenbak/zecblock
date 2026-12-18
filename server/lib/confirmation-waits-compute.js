'use strict';

/**
 * Writer for confirmation waits (migration 063), used only by
 * server/jobs/compute-confirmation-waits.js. The public reader lives in
 * server/api/lib/confirmation-waits.js.
 *
 * Inputs (all ours):
 *   - mempool_observer_sessions / mempool_receipts, written by the Rust
 *     `mempool-record` service on nodes ZecBlock operates;
 *   - block_capture_receipts of the same observers (when each received a block);
 *   - canonical blocks and transactions.
 *
 * A block is covered when some recorder session watched the mempool live from
 * the moment the previous block was received until this block was received
 * (so any transaction that reached one of our nodes in between was listed).
 * Its non-coinbase transactions are then classified; see classifyTransaction.
 * The end of a wait is the earliest receipt of the block by the recorder
 * observers, never the miner-written header time.
 */

// Blocks recomputed on every run, so reorgs below the tip replace stale rows.
const RECOMPUTE_WINDOW = 100;
const MAX_BLOCKS_PER_RUN = 2000;
// A block received without a previous-block receipt needs this much watching
// before it (about six target intervals).
const FALLBACK_LOOKBACK_MS = 150_000;
// Recent blocks may still be waiting for receipts or a recorder heartbeat.
const SETTLE_MS = 30_000;
const RETENTION_DAYS = 90;

// Lower bound on ZIP 317 logical actions; same formula as /api/privacy fee
// lanes. Version 7+ (NU8) transactions are unknown: post-quantum inputs and
// outputs are not in these counts.
const CONV_ACTIONS_SQL = `CASE WHEN t.version >= 7 THEN NULL ELSE GREATEST(2,
  GREATEST(COALESCE(t.vin_count,0), COALESCE(t.vout_count,0)) +
  GREATEST(COALESCE(t.sapling_spend_count,0), COALESCE(t.sapling_output_count,0)) +
  2 * COALESCE(t.sprout_joinsplit_count,0) +
  COALESCE(t.orchard_actions,0) + COALESCE(t.ironwood_actions,0)) END`;

const KIND_SQL = `CASE
  WHEN COALESCE(t.vin_count,0) = 0 AND COALESCE(t.vout_count,0) = 0 THEN 'fullyShielded'
  WHEN COALESCE(t.has_sapling,false) OR COALESCE(t.has_orchard,false) OR COALESCE(t.has_sprout,false) OR COALESCE(t.has_ironwood,false) THEN 'mixed'
  ELSE 'transparent' END`;

const ms = (value) => (value == null ? null : new Date(value).getTime());

/**
 * Decides whether a block is covered.
 * @param {{seenAtMs: number|null, prevSeenAtMs: number|null}} block
 * @param {Array<{startedAtMs: number, endMs: number}>} sessions
 */
function blockCoverage(block, sessions) {
  if (block.seenAtMs == null) return { covered: false, reason: 'block_not_seen' };
  const from = block.prevSeenAtMs != null && block.prevSeenAtMs < block.seenAtMs
    ? block.prevSeenAtMs
    : block.seenAtMs - FALLBACK_LOOKBACK_MS;
  const watched = sessions.some((s) => s.startedAtMs <= from && s.endMs >= block.seenAtMs);
  return watched ? { covered: true, reason: null } : { covered: false, reason: 'not_watching' };
}

/**
 * Classifies one non-coinbase transaction of a covered block.
 * @param {{height: number, seenAtMs: number}} block
 * @param {Array<{observer: string, receivedAtMs: number, source: 'stream'|'snapshot', tipHeight: number|null, mempoolCount: number|null}>} receipts
 */
function classifyTransaction(block, receipts) {
  const live = receipts
    .filter((r) => r.source === 'stream' && r.receivedAtMs <= block.seenAtMs)
    .sort((a, b) => a.receivedAtMs - b.receivedAtMs);
  if (live.length === 0) {
    const snapshot = receipts.some((r) => r.source === 'snapshot');
    return { status: snapshot ? 'censored' : 'unseen', observerCount: 0 };
  }
  const first = live[0];
  const observers = new Set(live.map((r) => r.observer));
  const earliestPerObserver = new Map();
  for (const r of live) if (!earliestPerObserver.has(r.observer)) earliestPerObserver.set(r.observer, r.receivedAtMs);
  const times = [...earliestPerObserver.values()];
  const base = {
    arrivedAtMs: first.receivedAtMs,
    observerCount: observers.size,
    spreadMs: observers.size > 1 ? Math.max(...times) - Math.min(...times) : null,
    mempoolCount: first.mempoolCount,
  };
  if (first.tipHeight != null && first.tipHeight >= block.height) {
    return { ...base, status: 'inconsistent' };
  }
  return {
    ...base,
    status: 'measured',
    waitMs: block.seenAtMs - first.receivedAtMs,
    blocksWaited: first.tipHeight != null ? block.height - first.tipHeight : null,
  };
}

async function loadRange(db, network) {
  const { rows: [r] } = await db.query(`
    SELECT (SELECT max(height) FROM blocks) AS tip,
           (SELECT max(height) FROM confirmation_wait_blocks WHERE network = $1) AS done,
           (SELECT min(height) FROM confirmation_wait_blocks WHERE network = $1) AS first_done,
           (SELECT min(started_at) FROM mempool_observer_sessions WHERE network = $1) AS since`, [network]);
  if (r.tip == null || r.since == null) return null;
  let from;
  if (r.done != null) {
    from = Math.max(Number(r.first_done), Number(r.done) - RECOMPUTE_WINDOW + 1);
  } else {
    const { rows: [f] } = await db.query(
      'SELECT min(height) AS h FROM blocks WHERE "timestamp" >= $1',
      [Math.floor(ms(r.since) / 1000) - 300]);
    if (f.h == null) return null;
    from = Math.max(1, Number(f.h));
  }
  const to = Math.min(Number(r.tip), from + MAX_BLOCKS_PER_RUN - 1);
  return from <= to ? { from, to } : null;
}

/** Recomputes waits for recent blocks. Returns a small summary. */
async function computeConfirmationWaits(db, { network, now = Date.now() }) {
  const range = await loadRange(db, network);
  if (!range) return { blocks: 0, transactions: 0, range: null };

  const { rows: observers } = await db.query(
    'SELECT DISTINCT observer FROM mempool_observer_sessions WHERE network = $1', [network]);
  const observerNames = observers.map((o) => o.observer);

  const { rows: blockRows } = await db.query(`
    SELECT b.height, b.hash, b.transaction_count,
           min(r.received_at) AS seen_at, count(DISTINCT r.observer)::int AS observers
      FROM blocks b
      LEFT JOIN block_capture_receipts r ON r.hash = b.hash AND r.observer = ANY($3::text[])
     WHERE b.height BETWEEN $1 AND $2
     GROUP BY b.height, b.hash, b.transaction_count
     ORDER BY b.height`, [range.from - 1, range.to, observerNames]);
  const byHeight = new Map(blockRows.map((b) => [Number(b.height), b]));

  const minSeen = Math.min(...blockRows.map((b) => ms(b.seen_at) ?? Infinity));
  const { rows: sessionRows } = await db.query(`
    SELECT started_at, COALESCE(ended_at, heartbeat_at) AS end_at
      FROM mempool_observer_sessions
     WHERE network = $1 AND COALESCE(ended_at, heartbeat_at) >= $2`,
  [network, new Date(Number.isFinite(minSeen) ? minSeen - FALLBACK_LOOKBACK_MS : now)]);
  const sessions = sessionRows.map((s) => ({ startedAtMs: ms(s.started_at), endMs: ms(s.end_at) }));

  const blocks = [];
  for (let h = range.from; h <= range.to; h++) {
    const b = byHeight.get(h);
    if (!b) break; // indexing gap: stop and retry next run
    const seenAtMs = ms(b.seen_at);
    if (seenAtMs != null && seenAtMs > now - SETTLE_MS) break;
    const coverage = blockCoverage({ seenAtMs, prevSeenAtMs: ms(byHeight.get(h - 1)?.seen_at) }, sessions);
    // A recent block nobody received yet may still get a receipt.
    if (coverage.reason === 'block_not_seen' && h > range.to - 10) break;
    blocks.push({ height: h, hash: b.hash, seenAtMs, observers: b.observers, ...coverage });
  }
  if (blocks.length === 0) return { blocks: 0, transactions: 0, range };

  const covered = blocks.filter((b) => b.covered);
  const { rows: txRows } = covered.length === 0 ? { rows: [] } : await db.query(`
    SELECT t.txid, t.block_height, t.fee, ${CONV_ACTIONS_SQL} AS conv_actions, ${KIND_SQL} AS kind
      FROM transactions t
      JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
     WHERE t.block_height = ANY($1::bigint[]) AND NOT COALESCE(t.is_coinbase, false)`,
  [covered.map((b) => b.height)]);

  const receiptsByTx = new Map();
  if (txRows.length > 0) {
    const { rows } = await db.query(`
      SELECT txid, observer, first_received_at, source, arrival_tip_height, mempool_count
        FROM mempool_receipts WHERE network = $1 AND txid = ANY($2::text[])`,
    [network, txRows.map((t) => t.txid)]);
    for (const r of rows) {
      const list = receiptsByTx.get(r.txid) || [];
      list.push({
        observer: r.observer,
        receivedAtMs: ms(r.first_received_at),
        source: r.source,
        tipHeight: r.arrival_tip_height == null ? null : Number(r.arrival_tip_height),
        mempoolCount: r.mempool_count,
      });
      receiptsByTx.set(r.txid, list);
    }
  }

  const blockByHeight = new Map(blocks.map((b) => [b.height, b]));
  const txCount = new Map();
  const waits = txRows.map((t) => {
    const block = blockByHeight.get(Number(t.block_height));
    txCount.set(block.height, (txCount.get(block.height) || 0) + 1);
    const c = classifyTransaction(block, receiptsByTx.get(t.txid) || []);
    return {
      txid: t.txid,
      height: block.height,
      status: c.status,
      arrivedAt: c.arrivedAtMs == null ? null : new Date(c.arrivedAtMs),
      seenAt: new Date(block.seenAtMs),
      waitMs: c.waitMs ?? null,
      blocksWaited: c.blocksWaited ?? null,
      observerCount: c.observerCount,
      spreadMs: c.spreadMs ?? null,
      mempoolCount: c.mempoolCount ?? null,
      fee: t.fee == null ? null : String(t.fee),
      convActions: t.conv_actions == null ? null : Number(t.conv_actions),
      kind: t.kind,
    };
  });

  const first = blocks[0].height;
  const last = blocks[blocks.length - 1].height;
  await db.query('BEGIN');
  try {
    await db.query('DELETE FROM confirmation_wait_blocks WHERE network = $1 AND height BETWEEN $2 AND $3', [network, first, last]);
    await db.query(`
      INSERT INTO confirmation_wait_blocks (height, hash, network, block_seen_at, covered, uncovered_reason, transactions, observers)
      SELECT h, hash, $1, seen, cov, reason, n, obs
        FROM unnest($2::bigint[], $3::text[], $4::timestamptz[], $5::boolean[], $6::text[], $7::int[], $8::smallint[])
          AS x(h, hash, seen, cov, reason, n, obs)`,
    [network, blocks.map((b) => b.height), blocks.map((b) => b.hash),
      blocks.map((b) => (b.seenAtMs == null ? null : new Date(b.seenAtMs))),
      blocks.map((b) => b.covered), blocks.map((b) => b.reason),
      blocks.map((b) => (b.covered ? txCount.get(b.height) || 0 : Math.max(0, Number(byHeight.get(b.height).transaction_count || 1) - 1))),
      blocks.map((b) => b.observers)]);
    if (waits.length > 0) {
      await db.query(`
        INSERT INTO transaction_waits (txid, network, block_height, status, arrived_at, block_seen_at, wait_ms,
          blocks_waited, observer_count, arrival_spread_ms, mempool_count, fee_zat, conv_actions, kind)
        SELECT * FROM unnest($1::text[], $2::text[], $3::bigint[], $4::text[], $5::timestamptz[], $6::timestamptz[],
          $7::bigint[], $8::int[], $9::smallint[], $10::bigint[], $11::int[], $12::bigint[], $13::int[], $14::text[])
        ON CONFLICT (txid) DO UPDATE SET network = EXCLUDED.network, block_height = EXCLUDED.block_height,
          status = EXCLUDED.status, arrived_at = EXCLUDED.arrived_at, block_seen_at = EXCLUDED.block_seen_at,
          wait_ms = EXCLUDED.wait_ms, blocks_waited = EXCLUDED.blocks_waited, observer_count = EXCLUDED.observer_count,
          arrival_spread_ms = EXCLUDED.arrival_spread_ms, mempool_count = EXCLUDED.mempool_count,
          fee_zat = EXCLUDED.fee_zat, conv_actions = EXCLUDED.conv_actions, kind = EXCLUDED.kind, computed_at = now()`,
      [waits.map((w) => w.txid), waits.map(() => network), waits.map((w) => w.height), waits.map((w) => w.status),
        waits.map((w) => w.arrivedAt), waits.map((w) => w.seenAt), waits.map((w) => w.waitMs),
        waits.map((w) => w.blocksWaited), waits.map((w) => w.observerCount), waits.map((w) => w.spreadMs),
        waits.map((w) => w.mempoolCount), waits.map((w) => w.fee), waits.map((w) => w.convActions),
        waits.map((w) => w.kind)]);
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  }
  return { blocks: blocks.length, covered: covered.length, transactions: waits.length, range: { from: first, to: last } };
}

/** Deletes raw receipts and ended sessions past retention. Derived rows stay. */
async function pruneReceipts(db, { network }) {
  const receipts = await db.query(
    `DELETE FROM mempool_receipts WHERE network = $1 AND first_received_at < now() - make_interval(days => $2)`,
    [network, RETENTION_DAYS]);
  const sessions = await db.query(
    `DELETE FROM mempool_observer_sessions WHERE network = $1 AND ended_at < now() - make_interval(days => $2)`,
    [network, RETENTION_DAYS]);
  return { receipts: receipts.rowCount, sessions: sessions.rowCount };
}

module.exports = {
  computeConfirmationWaits,
  pruneReceipts,
  blockCoverage,
  classifyTransaction,
  CONV_ACTIONS_SQL,
  RETENTION_DAYS,
};
