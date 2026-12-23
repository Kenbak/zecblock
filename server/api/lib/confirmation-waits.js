'use strict';

/**
 * Public reader for confirmation waits (migration 063). The writer is
 * server/lib/confirmation-waits-compute.js (job compute-confirmation-waits).
 *
 * A wait runs from the earliest live mempool receipt of a transaction by
 * ZecBlock's own observers to the earliest receipt of its canonical block by
 * the same observers. Only covered blocks count. Days are UTC days of the
 * block receipt; a window is N completed UTC days plus today (partial).
 * Percentiles are nearest-rank whole seconds and are null for groups with
 * fewer than MIN_SAMPLE measured transactions (p99: fewer than MIN_SAMPLE_P99).
 */

const { NODE_FEE, LEGACY_FEE, ZIP2009_FEE } = require('./zip317');

const MIN_SAMPLE = 20;
const MIN_SAMPLE_P99 = 100;
const READY_DAYS = 7;
// A UTC day is recorded when at least this share of its canonical blocks was covered.
const RECORDED_DAY_COVERAGE = 0.8;
const MAX_DAYS = 90;
const DAY_MS = 86_400_000;

// Recording began after ZIP 2009. Keep both fixed numeric partitions for
// all heights so callers can compare windows and sum each partition safely.
const feeBucketSql = rate => `CASE
  WHEN fee_zat IS NULL OR conv_actions IS NULL THEN 'unknown'
  WHEN fee_zat >= ${rate} * conv_actions THEN 'atLeast${rate}PerAction'
  WHEN fee_zat >= ${NODE_FEE} * conv_actions THEN 'from${NODE_FEE}To${rate - 1}PerAction'
  ELSE 'under${NODE_FEE}PerAction' END`;
const ACTIONS_BUCKET_SQL = `CASE
  WHEN conv_actions IS NULL THEN 'unknown'
  WHEN conv_actions <= 2 THEN '2'
  WHEN conv_actions <= 5 THEN '3to5'
  WHEN conv_actions <= 10 THEN '6to10'
  ELSE '11plus' END`;
const DEPTH_BUCKET_SQL = `CASE
  WHEN mempool_count IS NULL THEN 'unknown'
  WHEN mempool_count = 0 THEN '0'
  WHEN mempool_count < 10 THEN '1to9'
  WHEN mempool_count < 50 THEN '10to49'
  ELSE '50plus' END`;

const BUCKETS = {
  byFeePerActionZip2009: ['under400PerAction', 'from400To999PerAction', 'atLeast1000PerAction', 'unknown'],
  byFeePerAction: ['under400PerAction', 'from400To4999PerAction', 'atLeast5000PerAction', 'unknown'],
  byKind: ['transparent', 'mixed', 'fullyShielded'],
  byLogicalActions: ['2', '3to5', '6to10', '11plus', 'unknown'],
  byMempoolDepth: ['0', '1to9', '10to49', '50plus', 'unknown'],
};
const DIMENSION_SQL = {
  byFeePerActionZip2009: feeBucketSql(ZIP2009_FEE),
  byFeePerAction: feeBucketSql(LEGACY_FEE),
  byKind: 'kind',
  byLogicalActions: ACTIONS_BUCKET_SQL,
  byMempoolDepth: DEPTH_BUCKET_SQL,
};

const METHODOLOGY = 'A wait starts when one of ZecBlock\'s own observer nodes first received the transaction '
  + 'in its mempool and ends when the first of those nodes received the block that included it. Times are receipt '
  + 'times at our nodes, not network arrival times. Only covered blocks count: our mempool recording was live from '
  + 'the previous block until this one. In a covered block a transaction is measured, unseen (no live receipt '
  + 'before the block: mined before it reached us, or never relayed to us), censored (it arrived while we were not '
  + 'recording) or inconsistent (recorded at or above its block height). nextBlock counts measured transactions '
  + 'mined in the first block after they arrived. Fee per action divides the fee by a lower bound on ZIP 317 '
  + 'logical actions (at least two, transparent part approximated by max(inputs, outputs)). Zakura v1.11 uses '
  + '400 zatoshis per action. The mainnet wallet standard fell from 5,000 to 1,000 at block 3,590,000 (ZIP 2009). '
  + 'Recording began after that change. byFeePerActionZip2009 splits at 400 and 1,000. The legacy byFeePerAction '
  + 'splits the same transactions at 400 and 5,000. Version 7 transactions have unknown actions. '
  + 'Percentiles are nearest-rank whole seconds, null below 20 measured transactions (p99 below 100). '
  + 'Days are UTC days of the block receipt. A day is recorded when at least 80% of its blocks were covered; '
  + 'views need seven recorded complete days.';

/** @returns {number|null} 7–90, default 7; null when invalid. */
function parseDays(value) {
  if (value === undefined) return 7;
  if (typeof value !== 'string' || !/^\d{1,2}$/.test(value)) return null;
  const n = Number(value);
  return n >= 7 && n <= 90 ? n : null;
}

const pct = (numerator, denominator) => ({
  pct: denominator > 0 ? Math.round((numerator / denominator) * 10000) / 100 : null,
  numerator,
  denominator,
});

function stats(row) {
  const n = Number(row?.n || 0);
  const p = row?.p || [];
  const sec = (v) => (v == null ? null : Math.round(Number(v) / 1000));
  const enough = n >= MIN_SAMPLE;
  const withTip = Number(row?.bd || 0);
  return {
    transactions: n,
    waitSeconds: {
      p10: enough ? sec(p[0]) : null,
      median: enough ? sec(p[1]) : null,
      p90: enough ? sec(p[2]) : null,
      p99: n >= MIN_SAMPLE_P99 ? sec(p[3]) : null,
    },
    nextBlock: pct(Number(row?.b1 || 0), withTip),
    withinTwoBlocks: pct(Number(row?.b2 || 0), withTip),
  };
}

const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// Derived rows of blocks still on the canonical chain. A block nobody received
// is placed in a day by its header time; waits always use receipt times.
const CANONICAL_BLOCKS = `SELECT c.* FROM confirmation_wait_blocks c
  JOIN blocks b ON b.height = c.height AND b.hash = c.hash
 WHERE c.network = $1 AND COALESCE(c.block_seen_at, c.header_time) >= $2`;
const CANONICAL_WAITS = `SELECT w.* FROM transaction_waits w
  JOIN confirmation_wait_blocks c ON c.height = w.block_height
  JOIN blocks b ON b.height = c.height AND b.hash = c.hash
 WHERE w.network = $1 AND w.block_seen_at >= $2`;

async function readConfirmationWaits(db, { network, days, now = Date.now() }) {
  const todayStart = Math.floor(now / DAY_MS) * DAY_MS;
  const from = new Date(todayStart - days * DAY_MS);
  const dims = Object.entries(DIMENSION_SQL)
    .map(([dim, expr]) => `SELECT '${dim}' AS dim, (${expr})::text AS bucket, wait_ms, blocks_waited FROM w`)
    .join(' UNION ALL ');
  const agg = `count(*) AS n,
    percentile_disc(ARRAY[0.1, 0.5, 0.9, 0.99]) WITHIN GROUP (ORDER BY wait_ms) AS p,
    count(*) FILTER (WHERE blocks_waited = 1) AS b1,
    count(*) FILTER (WHERE blocks_waited <= 2) AS b2,
    count(blocks_waited) AS bd`;

  const [groups, points, statuses, blocks, daily, meta] = await Promise.all([
    db.query(`
      WITH w AS (SELECT * FROM (${CANONICAL_WAITS}) x WHERE status = 'measured')
      SELECT 'overall' AS dim, 'all' AS bucket, ${agg} FROM w
      UNION ALL
      SELECT dim, bucket, ${agg} FROM (${dims}) g GROUP BY dim, bucket`, [network, from]),
    db.query(`
      SELECT to_char((block_seen_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day, ${agg}
        FROM (${CANONICAL_WAITS}) w
       WHERE status = 'measured'
       GROUP BY 1 ORDER BY 1`, [network, from]),
    db.query(`
      SELECT status, count(*)::int AS n FROM (${CANONICAL_WAITS}) w GROUP BY status`, [network, from]),
    db.query(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE covered)::int AS covered,
             count(*) FILTER (WHERE uncovered_reason = 'not_watching')::int AS not_watching,
             count(*) FILTER (WHERE uncovered_reason = 'block_not_seen')::int AS block_not_seen,
             count(*) FILTER (WHERE uncovered_reason = 'previous_not_seen')::int AS previous_not_seen,
             COALESCE(sum(transactions) FILTER (WHERE NOT covered), 0)::int AS uncovered_tx
        FROM (${CANONICAL_BLOCKS}) c`, [network, from]),
    // Daily coverage over the longest window decides which days count as recorded.
    db.query(`
      SELECT to_char((COALESCE(block_seen_at, header_time) AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day,
             count(*)::int AS total, count(*) FILTER (WHERE covered)::int AS covered
        FROM (${CANONICAL_BLOCKS}) c GROUP BY 1`, [network, new Date(todayStart - MAX_DAYS * DAY_MS)]),
    db.query(`
      SELECT (SELECT min(block_seen_at) FROM confirmation_wait_blocks WHERE network = $1 AND covered) AS since,
             (SELECT count(DISTINCT observer)::int FROM mempool_observer_sessions
               WHERE network = $1 AND ended_at IS NULL AND heartbeat_at > now() - interval '60 seconds') AS live,
             (SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY arrival_spread_ms) FROM transaction_waits
               WHERE network = $1 AND block_seen_at >= $2 AND status = 'measured' AND observer_count > 1) AS spread`,
    [network, from]),
  ]);

  const byKey = new Map(groups.rows.map((r) => [`${r.dim}:${r.bucket}`, r]));
  const totals = { overall: stats(byKey.get('overall:all')) };
  for (const [dim, buckets] of Object.entries(BUCKETS)) {
    totals[dim] = Object.fromEntries(buckets.map((b) => [b, stats(byKey.get(`${dim}:${b}`))]));
  }

  const pointByDay = new Map(points.rows.map((r) => [r.day, r]));
  const sinceMs = meta.rows[0].since ? new Date(meta.rows[0].since).getTime() : null;
  const coverageByDay = new Map(daily.rows.map((r) => [r.day, r]));
  const isRecorded = (date) => {
    const c = coverageByDay.get(date);
    return Boolean(c && c.total > 0 && c.covered / c.total >= RECORDED_DAY_COVERAGE);
  };
  let completeDays = 0;
  for (let t = todayStart - MAX_DAYS * DAY_MS; t < todayStart; t += DAY_MS) if (isRecorded(utcDay(t))) completeDays += 1;
  const series = [];
  for (let t = todayStart - days * DAY_MS; t <= todayStart; t += DAY_MS) {
    const date = utcDay(t);
    const recorded = isRecorded(date);
    const c = coverageByDay.get(date);
    const day = stats(pointByDay.get(date));
    // Flat copies for chart tooling (lib/chart-catalog.ts reads one level);
    // null on days with too little coverage to describe.
    series.push({
      date, partial: t === todayStart, recorded,
      coveragePct: c && c.total > 0 ? Math.round((c.covered / c.total) * 10000) / 100 : null,
      ...day,
      p10Seconds: recorded ? day.waitSeconds.p10 : null,
      medianSeconds: recorded ? day.waitSeconds.median : null,
      p90Seconds: recorded ? day.waitSeconds.p90 : null,
      nextBlockPct: recorded ? day.nextBlock.pct : null,
    });
  }

  const status = Object.fromEntries(statuses.rows.map((r) => [r.status, r.n]));
  const b = blocks.rows[0];
  const spread = meta.rows[0].spread;
  return {
    success: true,
    network,
    window: { days, from: utcDay(from.getTime()), to: utcDay(todayStart), todayPartial: true },
    recordingSince: sinceMs == null ? null : new Date(sinceMs).toISOString(),
    completeDays,
    ready: completeDays >= READY_DAYS,
    totals,
    points: series,
    coverage: {
      blocks: { total: b.total, covered: b.covered, uncovered: { notWatching: b.not_watching, blockNotSeen: b.block_not_seen, previousNotSeen: b.previous_not_seen } },
      transactions: {
        measured: status.measured || 0,
        unseen: status.unseen || 0,
        censored: status.censored || 0,
        inconsistent: status.inconsistent || 0,
        inUncoveredBlocks: b.uncovered_tx,
      },
      observers: {
        recordingNow: meta.rows[0].live,
        medianArrivalSpreadMs: spread == null ? null : Number(spread),
      },
    },
    methodology: METHODOLOGY,
  };
}

/** Per-transaction wait for a confirmed transaction in a canonical block, or null. */
async function readTransactionWait(db, txid) {
  const { rows: [r] } = await db.query(`
    SELECT w.status, w.wait_ms, w.blocks_waited, w.observer_count
      FROM transaction_waits w
      JOIN confirmation_wait_blocks c ON c.height = w.block_height
      JOIN blocks b ON b.height = c.height AND b.hash = c.hash
     WHERE w.txid = $1`, [txid]);
  if (!r) return null;
  return {
    status: r.status,
    seconds: r.wait_ms == null ? null : Math.round(Number(r.wait_ms) / 1000),
    blocks: r.blocks_waited,
    observerCount: r.observer_count,
  };
}

/** Earliest live receipt of a pending transaction by our observers, or null. */
async function readFirstReceived(db, txid) {
  const { rows: [r] } = await db.query(`
    SELECT min(first_received_at) AS at FROM mempool_receipts WHERE txid = $1 AND source = 'stream'`, [txid]);
  return r?.at ? new Date(r.at).toISOString() : null;
}

module.exports = {
  readConfirmationWaits,
  readTransactionWait,
  readFirstReceived,
  parseDays,
  stats,
  MIN_SAMPLE,
  READY_DAYS,
  RECORDED_DAY_COVERAGE,
};
