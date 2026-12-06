'use strict';

/**
 * Daily post-quantum (Bonsai, NU8) supply, exact from the indexed chain.
 *
 * Bonsai coins are transparent outputs with script_type 'pq_bonsai'. A coin
 * adds its value on the UTC day of the block that created it and removes it on
 * the UTC day of the block that spent it. The node reports no separate pool for
 * them, so this is the authoritative history and needs no snapshot job or
 * backfill. Values are exact integer zatoshis, returned as decimal strings.
 *
 * Days follow ZecBlock's UTC-day windows: each completed UTC day, then today
 * (in progress since 00:00 UTC).
 */

const DAY_MS = 86_400_000;

function utcDay(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * @param {{ query: Function }} pool
 * @param {{ startDate: string | null, today?: Date }} options
 *   startDate: first UTC day (YYYY-MM-DD) of the window, or null for all
 *   history from the first Bonsai coin.
 * @returns {Promise<Array<{ date: string, zat: string }>>} empty when the
 *   chain has no Bonsai coins yet.
 */
async function readPostQuantumHistory(pool, { startDate, today = new Date() }) {
  const result = await pool.query(`
    WITH pq AS (
      SELECT o.value, created.block_time AS created_time, spent.block_time AS spent_time
      FROM transaction_outputs o
      JOIN transactions created ON created.txid = o.txid
      LEFT JOIN transactions spent ON spent.txid = o.spent_txid
      WHERE o.script_type = 'pq_bonsai'
    ),
    deltas AS (
      SELECT (to_timestamp(created_time) AT TIME ZONE 'UTC')::date AS day, value AS delta FROM pq
      UNION ALL
      SELECT (to_timestamp(spent_time) AT TIME ZONE 'UTC')::date AS day, -value AS delta
      FROM pq WHERE spent_time IS NOT NULL
    )
    SELECT day::text AS day, SUM(delta)::text AS delta
    FROM deltas
    GROUP BY day
    ORDER BY day
  `);
  if (result.rows.length === 0) return [];

  const deltas = result.rows.map(row => ({ day: row.day, delta: BigInt(row.delta) }));
  const end = utcDay(today);
  const first = startDate ?? deltas[0].day;
  if (first > end) return [];

  // Balance carried into the window from earlier days.
  let balance = 0n;
  let index = 0;
  while (index < deltas.length && deltas[index].day < first) {
    balance += deltas[index].delta;
    index += 1;
  }

  const points = [];
  for (let t = Date.parse(`${first}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += DAY_MS) {
    const day = new Date(t).toISOString().slice(0, 10);
    while (index < deltas.length && deltas[index].day === day) {
      balance += deltas[index].delta;
      index += 1;
    }
    points.push({ date: day, zat: balance.toString() });
  }
  return points;
}

module.exports = { readPostQuantumHistory };
