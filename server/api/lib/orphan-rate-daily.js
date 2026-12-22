// Daily observed orphan rate for the mining page chart.
//
// Same orphan definition as orphan-rates.js (indexer reorg archives plus
// node-validated captured competitors, deduplicated by hash, minus hashes that
// are canonical again; only captures at already-indexed heights), bucketed by
// UTC day of the block-header timestamp, in one SQL snapshot.

const { RACE_WINDOW_SECONDS, lateCaptureSql, raceRate } = require('./orphan-race');
const { getUnnamedPoolTagSql } = require('../mining-pools');
const { orphanPoolName } = require('./orphan-rates');

const MIN_DAYS = 7;
const MAX_DAYS = 90;
const DEFAULT_DAYS = 60;

// Dated changes in how much we can observe, shown on the chart so a jump in
// the rate is not mistaken for a network change. Public, coarse descriptions only.
const COVERAGE_EVENTS = [
  // 1 -> 4 at 19:55 UTC (regional observers), 4 -> 10 at 22:16 UTC (zecminingpool.com nodes).
  { at: '2026-11-05T19:55:00Z', kind: 'observers', label: 'Observers expanded from 1 to 10 during 5 Nov' },
];

const DAILY_SQL = `
WITH clock AS (
  SELECT floor(extract(epoch FROM now()))::bigint AS as_of
), days AS (
  SELECT d AS day_start, d + 86400 AS day_end
  FROM clock, generate_series((as_of / 86400 - ($1::integer - 1)) * 86400, (as_of / 86400) * 86400, 86400) d
), range AS (
  SELECT min(day_start) AS range_start, max(day_end) AS range_end FROM days
), observed AS (
  SELECT DISTINCT ON (hash) hash, timestamp, late
  FROM (
    SELECT ob.hash, ob.timestamp, false AS late, 0 AS priority
    FROM orphaned_blocks ob, range
    WHERE ob.source='indexer' AND ob.consensus_valid IS DISTINCT FROM false
      AND ob.timestamp >= range.range_start AND ob.timestamp < range.range_end
    UNION ALL
    SELECT c.hash, c.timestamp, ${lateCaptureSql('c.hash', 'replacement.hash')} AS late, 1 AS priority
    FROM captured_blocks c JOIN blocks replacement ON replacement.height=c.height, range
    WHERE replacement.hash <> c.hash
      AND c.timestamp >= range.range_start AND c.timestamp < range.range_end
  ) evidence
  WHERE NOT EXISTS (SELECT 1 FROM blocks canonical WHERE canonical.hash=evidence.hash)
  ORDER BY hash, priority
), canonical AS (
  SELECT (b.timestamp / 86400) * 86400 AS day_start, count(*)::bigint AS n
  FROM blocks b, range WHERE b.timestamp >= range.range_start AND b.timestamp < range.range_end
  GROUP BY 1
), orphans AS (
  SELECT (o.timestamp / 86400) * 86400 AS day_start, count(*)::bigint AS n,
         count(*) FILTER (WHERE o.late)::bigint AS late FROM observed o GROUP BY 1
)
SELECT d.day_start, d.day_end, clock.as_of,
       coalesce(c.n, 0) AS canonical_blocks, coalesce(o.n, 0) AS orphaned_blocks,
       coalesce(o.late, 0) AS late_orphaned_blocks,
       (SELECT min(timestamp) FROM blocks) AS history_start,
       (SELECT floor(extract(epoch FROM min(collection_started_at)))::bigint FROM block_capture_observers) AS capture_start
FROM days d CROSS JOIN clock
LEFT JOIN canonical c ON c.day_start = d.day_start
LEFT JOIN orphans o ON o.day_start = d.day_start
ORDER BY d.day_start
`;

// Per-pool variant: the same CTEs, with each orphan's attribution kept from
// its preferred source row (indexer archive first) and every count grouped by
// miner_address plus coinbase tag exactly as ORPHAN_RATES_SQL does. One row per
// (day, miner_address, tag); days without any block keep one row with null keys.
const DAILY_BY_POOL_SQL = `
WITH clock AS (
  SELECT floor(extract(epoch FROM now()))::bigint AS as_of
), days AS (
  SELECT d AS day_start, d + 86400 AS day_end
  FROM clock, generate_series((as_of / 86400 - ($1::integer - 1)) * 86400, (as_of / 86400) * 86400, 86400) d
), range AS (
  SELECT min(day_start) AS range_start, max(day_end) AS range_end FROM days
), observed AS (
  SELECT DISTINCT ON (hash) hash, timestamp, miner_address, coinbase_hex, late
  FROM (
    SELECT ob.hash, ob.timestamp, ob.miner_address, ob.coinbase_hex, false AS late, 0 AS priority
    FROM orphaned_blocks ob, range
    WHERE ob.source='indexer' AND ob.consensus_valid IS DISTINCT FROM false
      AND ob.timestamp >= range.range_start AND ob.timestamp < range.range_end
    UNION ALL
    SELECT c.hash, c.timestamp, c.miner_address, c.coinbase_hex,
           ${lateCaptureSql('c.hash', 'replacement.hash')} AS late, 1 AS priority
    FROM captured_blocks c JOIN blocks replacement ON replacement.height=c.height, range
    WHERE replacement.hash <> c.hash
      AND c.timestamp >= range.range_start AND c.timestamp < range.range_end
  ) evidence
  WHERE NOT EXISTS (SELECT 1 FROM blocks canonical WHERE canonical.hash=evidence.hash)
  ORDER BY hash, priority
), counts AS (
  SELECT (b.timestamp / 86400) * 86400 AS day_start, b.miner_address, ${getUnnamedPoolTagSql('b.miner_address', 'b.coinbase_hex')} AS tag,
         count(*)::bigint AS canonical_blocks, 0::bigint AS orphaned_blocks, 0::bigint AS late_orphaned_blocks
  FROM blocks b, range WHERE b.timestamp >= range.range_start AND b.timestamp < range.range_end
  GROUP BY 1, 2, 3
  UNION ALL
  SELECT (o.timestamp / 86400) * 86400 AS day_start, o.miner_address, ${getUnnamedPoolTagSql('o.miner_address', 'o.coinbase_hex')} AS tag,
         0::bigint AS canonical_blocks, count(*)::bigint AS orphaned_blocks,
         count(*) FILTER (WHERE o.late)::bigint AS late_orphaned_blocks
  FROM observed o GROUP BY 1, 2, 3
)
SELECT d.day_start, d.day_end, clock.as_of, c.miner_address, c.tag,
       coalesce(c.canonical_blocks, 0) AS canonical_blocks, coalesce(c.orphaned_blocks, 0) AS orphaned_blocks,
       coalesce(c.late_orphaned_blocks, 0) AS late_orphaned_blocks,
       (SELECT min(timestamp) FROM blocks) AS history_start,
       (SELECT floor(extract(epoch FROM min(collection_started_at)))::bigint FROM block_capture_observers) AS capture_start
FROM days d CROSS JOIN clock
LEFT JOIN counts c ON c.day_start = d.day_start
ORDER BY d.day_start
`;

function count(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid daily orphan-rate count');
  return n;
}

function parseDays(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_DAYS;
  const n = Number(value);
  if (!Number.isInteger(n) || n < MIN_DAYS || n > MAX_DAYS) return null;
  return n;
}

function isoDay(seconds) {
  return new Date(Number(seconds) * 1000).toISOString().slice(0, 10);
}

function rowCounts(row) {
  const canonicalBlocks = count(row.canonical_blocks);
  const orphanedBlocks = count(row.orphaned_blocks);
  const lateOrphanedBlocks = row.late_orphaned_blocks == null ? 0 : count(row.late_orphaned_blocks);
  if (lateOrphanedBlocks > orphanedBlocks) throw new Error('Invalid daily orphan-rate count');
  return { canonicalBlocks, orphanedBlocks, lateOrphanedBlocks };
}

// One chart point. A day before indexed history began has no meaningful
// denominator, nor does a day without canonical blocks; observed zero stays zero.
function dayPoint(dayStart, dayEnd, { canonicalBlocks, orphanedBlocks, lateOrphanedBlocks }, historyStart, asOf) {
  const raceOrphanedBlocks = orphanedBlocks - lateOrphanedBlocks;
  const start = Number(dayStart);
  const complete = historyStart != null && historyStart <= start && canonicalBlocks > 0;
  return {
    date: isoDay(start),
    canonicalBlocks,
    orphanedBlocks,
    raceOrphanedBlocks,
    lateOrphanedBlocks,
    rate: complete ? orphanedBlocks / (canonicalBlocks + orphanedBlocks) : null,
    raceRate: complete ? raceRate(canonicalBlocks, raceOrphanedBlocks) : null,
    partial: Number(dayEnd) > asOf,
  };
}

function snapshotMeta(rows) {
  if (!rows.length) throw new Error('Missing daily orphan-rate snapshot');
  return {
    asOf: Number(rows[0].as_of),
    historyStart: rows[0].history_start == null ? null : Number(rows[0].history_start),
  };
}

function formatDaily(rows, { nu7Timestamp = null } = {}) {
  const { asOf, historyStart } = snapshotMeta(rows);
  const days = rows.map(row => dayPoint(row.day_start, row.day_end, rowCounts(row), historyStart, asOf));
  const events = [];
  if (rows[0].capture_start != null) {
    events.push({ at: new Date(Number(rows[0].capture_start) * 1000).toISOString(), kind: 'capture', label: 'Competing-block capture began' });
  }
  for (const e of COVERAGE_EVENTS) events.push({ ...e });
  if (Number.isFinite(nu7Timestamp) && nu7Timestamp > 0) {
    events.push({ at: new Date(nu7Timestamp * 1000).toISOString(), kind: 'nu7', label: 'NU7 activated' });
  }
  const first = Date.parse(`${days[0].date}T00:00:00Z`);
  return {
    success: true,
    asOf: new Date(asOf * 1000).toISOString(),
    timeBasis: 'block-header-utc-day',
    raceWindowSeconds: RACE_WINDOW_SECONDS,
    days,
    events: events.filter(e => Date.parse(e.at) >= first && Date.parse(e.at) <= asOf * 1000)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
  };
}

/**
 * Network series plus one series per pool from DAILY_BY_POOL_SQL rows (one per
 * day, miner_address and tag). Pool names resolve exactly as in the per-pool
 * orphan-rate table; every pool covers every charted day.
 */
function formatDailyByPool(rows, options = {}) {
  const { asOf, historyStart } = snapshotMeta(rows);
  const totals = new Map();
  const pools = new Map();
  for (const row of rows) {
    const key = Number(row.day_start);
    const day = totals.get(key) || { ...row, canonical_blocks: 0, orphaned_blocks: 0, late_orphaned_blocks: 0 };
    const counts = rowCounts(row);
    day.canonical_blocks += counts.canonicalBlocks;
    day.orphaned_blocks += counts.orphanedBlocks;
    day.late_orphaned_blocks += counts.lateOrphanedBlocks;
    totals.set(key, day);
    if (counts.canonicalBlocks + counts.orphanedBlocks === 0) continue;
    const name = orphanPoolName(row.miner_address, row.tag);
    const byDay = pools.get(name) || new Map();
    const prev = byDay.get(key) || { canonicalBlocks: 0, orphanedBlocks: 0, lateOrphanedBlocks: 0 };
    byDay.set(key, {
      canonicalBlocks: prev.canonicalBlocks + counts.canonicalBlocks,
      orphanedBlocks: prev.orphanedBlocks + counts.orphanedBlocks,
      lateOrphanedBlocks: prev.lateOrphanedBlocks + counts.lateOrphanedBlocks,
    });
    pools.set(name, byDay);
  }
  const dayRows = [...totals.values()].sort((a, b) => Number(a.day_start) - Number(b.day_start));
  const network = formatDaily(dayRows, options);
  const empty = { canonicalBlocks: 0, orphanedBlocks: 0, lateOrphanedBlocks: 0 };
  const series = [...pools.entries()].map(([name, byDay]) => {
    const days = dayRows.map(d => dayPoint(d.day_start, d.day_end, byDay.get(Number(d.day_start)) || empty, historyStart, asOf));
    const canonical = days.reduce((n, d) => n + d.canonicalBlocks, 0);
    const orphaned = days.reduce((n, d) => n + d.orphanedBlocks, 0);
    return { pool: name, days, canonical, orphaned };
  }).sort((a, b) => b.canonical - a.canonical || b.orphaned - a.orphaned || a.pool.localeCompare(b.pool));
  return { ...network, pools: series.map(({ pool, days }) => ({ pool, days })) };
}

/** NU7 activation header time when the serving node reports a height and it is indexed. */
async function nu7Timestamp(pool, nu7Height) {
  if (!Number.isSafeInteger(nu7Height) || nu7Height <= 0) return null;
  const { rows } = await pool.query('SELECT timestamp FROM blocks WHERE height = $1', [nu7Height]);
  return rows.length ? Number(rows[0].timestamp) : null;
}

function parseByPool(value) {
  if (value === undefined || value === null || value === '') return false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

async function orphanRateDaily(pool, { days = DEFAULT_DAYS, nu7Height = null, byPool = false } = {}) {
  const [{ rows }, nu7] = await Promise.all([
    pool.query(byPool ? DAILY_BY_POOL_SQL : DAILY_SQL, [days]), nu7Timestamp(pool, nu7Height),
  ]);
  return (byPool ? formatDailyByPool : formatDaily)(rows, { nu7Timestamp: nu7 });
}

module.exports = { orphanRateDaily, formatDaily, formatDailyByPool, parseDays, parseByPool, DAILY_SQL, DAILY_BY_POOL_SQL, COVERAGE_EVENTS, MIN_DAYS, MAX_DAYS, DEFAULT_DAYS };
