'use strict';

/**
 * Quantum-exposure breakdowns for /quantum:
 *
 * - readExposureBreakdown: the exposed transparent balance (the same set as
 *   /api/transparent/exposed/summary) split by who holds it (exchange,
 *   mining pool, other labelled service, unlabelled) and by how long since
 *   the coins last moved. Exposed coins that have been idle for years are the
 *   ones least likely ever to move to post-quantum coins.
 * - readBonsaiTxRate: per UTC day, Bonsai transactions as a share of all
 *   transactions, from the post-quantum summary (migration 057), plus the
 *   daily exposed-balance snapshots (migration 062).
 * - snapshotExposure: writes the current UTC day's snapshot (job only).
 *
 * Amounts are integer zatoshis as decimal strings.
 */

const DAY = 86_400;
const YEAR = 365.25 * DAY;

/** Exposed reusable addresses: same rule as /api/transparent/exposed. */
const EXPOSED_ADDRESS_FILTER = `a.address NOT LIKE 'tu%' AND (
  a.total_sent > 0
  OR EXISTS (SELECT 1 FROM transparent_key_exposures e WHERE e.derived_address = a.address)
)`;

const ENTITIES = ['exchange', 'mining', 'other', 'unlabelled'];
/** Upper bounds in years; the last bucket is open-ended. */
const IDLE_BUCKETS = [
  { key: 'lt1y', maxYears: 1 },
  { key: '1to3y', maxYears: 3 },
  { key: '3to5y', maxYears: 5 },
  { key: '5yPlus', maxYears: null },
];

function idleCase(col) {
  const whens = IDLE_BUCKETS.filter((b) => b.maxYears != null)
    .map((b) => `WHEN ${col} >= $1::bigint - ${Math.round(b.maxYears * YEAR)} THEN '${b.key}'`).join(' ');
  return `CASE WHEN ${col} IS NULL THEN 'unknown' ${whens} ELSE '5yPlus' END`;
}

const ADDRESS_SQL = `
  SELECT CASE WHEN l.category IN ('exchange', 'mining') THEN l.category
              WHEN l.category IS NOT NULL THEN 'other'
              ELSE 'unlabelled' END AS entity,
         ${idleCase('a.last_seen')} AS idle,
         COUNT(*)::bigint AS addresses,
         COALESCE(SUM(a.balance), 0)::text AS zat
  FROM addresses a
  LEFT JOIN address_labels l ON l.address = a.address
  WHERE a.balance > 0 AND ${EXPOSED_ADDRESS_FILTER}
  GROUP BY 1, 2`;

// Unspent pay-to-pubkey and bare-multisig outputs carry their key in the
// script and have no address (so no label); idle time is the output's age.
const DIRECT_SQL = `
  WITH direct AS (
    SELECT DISTINCT txid, vout_index FROM transparent_key_exposures
    WHERE script_type IN ('pubkey', 'multisig')
  )
  SELECT ${idleCase('t.block_time')} AS idle,
         COUNT(*)::bigint AS outputs,
         COALESCE(SUM(o.value), 0)::text AS zat
  FROM direct d
  JOIN transaction_outputs o ON o.txid = d.txid AND o.vout_index = d.vout_index
  JOIN transactions t ON t.txid = d.txid
  WHERE o.address IS NULL
    AND NOT EXISTS (SELECT 1 FROM transaction_inputs i WHERE i.prev_txid = d.txid AND i.prev_vout = d.vout_index)
  GROUP BY 1`;

/** Pure: folds the grouped rows into totals by entity and by idle time. */
function shapeBreakdown(addressRows, directRows, now) {
  const zero = () => ({ addresses: 0, outputs: 0, zat: 0n });
  const byEntity = Object.fromEntries(ENTITIES.map((k) => [k, zero()]));
  const byIdle = Object.fromEntries([...IDLE_BUCKETS.map((b) => b.key), 'unknown'].map((k) => [k, zero()]));
  let total = 0n;
  for (const r of addressRows) {
    const zat = BigInt(r.zat);
    const n = Number(r.addresses);
    const entity = byEntity[r.entity] ?? byEntity.unlabelled;
    const idle = byIdle[r.idle] ?? byIdle.unknown;
    entity.addresses += n; entity.zat += zat;
    idle.addresses += n; idle.zat += zat;
    total += zat;
  }
  for (const r of directRows) {
    const zat = BigInt(r.zat);
    const n = Number(r.outputs);
    byEntity.unlabelled.outputs += n; byEntity.unlabelled.zat += zat;
    const idle = byIdle[r.idle] ?? byIdle.unknown;
    idle.outputs += n; idle.zat += zat;
    total += zat;
  }
  const out = (o) => ({ addresses: o.addresses, outputs: o.outputs, zat: o.zat.toString() });
  return {
    asOf: new Date(now * 1000).toISOString(),
    totalZat: total.toString(),
    byEntity: ENTITIES.map((key) => ({ key, ...out(byEntity[key]) })),
    byIdle: [...IDLE_BUCKETS.map((b) => b.key), 'unknown']
      .map((key) => ({ key, ...out(byIdle[key]) }))
      .filter((b) => b.key !== 'unknown' || b.zat !== '0'),
  };
}

async function readExposureBreakdown(db, { now = Math.floor(Date.now() / 1000) } = {}) {
  const [addresses, direct] = await Promise.all([db.query(ADDRESS_SQL, [now]), db.query(DIRECT_SQL, [now])]);
  return shapeBreakdown(addresses.rows, direct.rows, now);
}

// Days are counted over summarised canonical blocks only, so a day still
// being summarised is a share of its summarised blocks, never an undercount.
// Both sides include block-reward (coinbase) transactions.
const TX_RATE_SQL = `
  SELECT to_char(to_timestamp(b."timestamp") AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
         SUM(b.transaction_count)::bigint AS transactions,
         SUM(s.bonsai_txs)::bigint AS bonsai_transactions,
         COUNT(*)::int AS blocks
  FROM post_quantum_flow_blocks s
  JOIN blocks b ON b.height = s.height AND b.hash = s.block_hash
  WHERE b.transaction_count IS NOT NULL
  GROUP BY 1
  ORDER BY 1`;

function shapeTxRate(rows) {
  return rows.map((r) => {
    const transactions = Number(r.transactions);
    const bonsai = Number(r.bonsai_transactions);
    return { date: r.date, blocks: Number(r.blocks), transactions, bonsaiTransactions: bonsai, pct: transactions > 0 ? (bonsai / transactions) * 100 : null };
  });
}

/**
 * Daily Bonsai transaction share ([] before the summary exists, pre-NU8) and
 * the daily exposed-balance snapshots ([] before migration 062).
 */
async function readBonsaiTxRate(db) {
  const txRate = db.query(TX_RATE_SQL).then((r) => shapeTxRate(r.rows), (e) => {
    if (e && e.code === '42P01') return []; // summary table not created yet
    throw e;
  });
  const [daily, exposure] = await Promise.all([txRate, readExposureDaily(db)]);
  return { daily, exposure };
}

// ─── Daily exposure snapshot (migration 062) ───────────────────────────────

/** Writes the current UTC day's snapshot from the breakdown at the tip. */
async function snapshotExposure(db, { now = Math.floor(Date.now() / 1000) } = {}) {
  const { rows: [tip] } = await db.query('SELECT MAX(height) AS h FROM blocks');
  if (tip?.h == null) throw new Error('no indexed blocks');
  const b = await readExposureBreakdown(db, { now });
  const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
  const day = new Date(now * 1000).toISOString().slice(0, 10);
  const row = {
    day,
    height: Number(tip.h),
    exposedZat: b.totalZat,
    addresses: sum(b.byEntity, (e) => e.addresses),
    outputs: sum(b.byEntity, (e) => e.outputs),
    exchangeZat: b.byEntity.find((e) => e.key === 'exchange').zat,
    idle5yZat: b.byIdle.find((e) => e.key === '5yPlus')?.zat ?? '0',
  };
  await db.query(`
    INSERT INTO quantum_exposure_daily (day, height, exposed_zat, exposed_addresses, exposed_outputs, exchange_zat, idle_5y_zat, captured_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, now())
    ON CONFLICT (day) DO UPDATE SET height = EXCLUDED.height, exposed_zat = EXCLUDED.exposed_zat,
      exposed_addresses = EXCLUDED.exposed_addresses, exposed_outputs = EXCLUDED.exposed_outputs,
      exchange_zat = EXCLUDED.exchange_zat, idle_5y_zat = EXCLUDED.idle_5y_zat, captured_at = now()`,
  [row.day, row.height, row.exposedZat, row.addresses, row.outputs, row.exchangeZat, row.idle5yZat]);
  return row;
}

const EXPOSURE_DAILY_SQL = `
  SELECT to_char(day, 'YYYY-MM-DD') AS date, height, exposed_zat::text, exposed_addresses, exposed_outputs,
         exchange_zat::text, idle_5y_zat::text
  FROM quantum_exposure_daily ORDER BY day`;

async function readExposureDaily(db) {
  try {
    const { rows } = await db.query(EXPOSURE_DAILY_SQL);
    return rows.map((r) => ({
      date: r.date, height: Number(r.height), exposedZat: r.exposed_zat, addresses: Number(r.exposed_addresses),
      outputs: Number(r.exposed_outputs), exchangeZat: r.exchange_zat, idle5yZat: r.idle_5y_zat,
    }));
  } catch (e) {
    if (e && e.code === '42P01') return []; // migration 062 not applied yet
    throw e;
  }
}

module.exports = {
  EXPOSED_ADDRESS_FILTER, ENTITIES, IDLE_BUCKETS,
  readExposureBreakdown, readBonsaiTxRate, snapshotExposure, readExposureDaily,
  // exported for tests
  shapeBreakdown, shapeTxRate, ADDRESS_SQL, DIRECT_SQL, TX_RATE_SQL,
};
