'use strict';

/**
 * Period totals and largest net movements of one transparent address.
 *
 * Authority: `address_transactions`, one row per (address, transaction) of the
 * confirmed canonical chain, the ledger the address balance is rebuilt from.
 * value_out is everything the transaction paid to the address, value_in
 * everything it spent from it, so change returned to the address counts in
 * both and cancels in the net.
 *
 * Range: inclusive UTC days by block time, like every other from/to in this
 * API. Block times are not monotonic in height, so the day bounds are turned
 * into the lowest and highest block height inside the range, which the primary
 * key (address, block_height, tx_index, txid) can seek to, and block_time is
 * still checked on every row.
 *
 * All reads share one repeatable-read snapshot and one time budget. An address
 * too busy for the budget gets an error, never a partial total.
 */

const { measureRequestTiming } = require('../request-timing-context');

const DAY_S = 86400;
// Below the v1 internal dispatch deadline (8 s).
const TIME_BUDGET_MS = 6500;
const MAX_LISTED = 5;

class AddressActivityError extends Error {
  constructor(message, code, status = 400) {
    super(message);
    this.publicMessage = message;
    this.code = code;
    this.status = status;
  }
}

function parseDay(value, name) {
  if (value === undefined) return null;
  const start = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  // Date.parse rolls some impossible days over (February 30); the round trip does not.
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== value) {
    throw new AddressActivityError(`${name} must be a UTC date, YYYY-MM-DD`, 'ACTIVITY_RANGE_INVALID');
  }
  return start / 1000;
}

/** @returns {{ from: string|null, to: string|null, start: number|null, end: number|null }} end is exclusive. */
function parseRange({ from, to } = {}) {
  const start = parseDay(from, 'from');
  const last = parseDay(to, 'to');
  if (start !== null && last !== null && start > last) {
    throw new AddressActivityError('from must not be after to', 'ACTIVITY_RANGE_INVALID');
  }
  return { from: from ?? null, to: to ?? null, start, end: last === null ? null : last + DAY_S };
}

const TIP_SQL = 'SELECT height, hash, timestamp FROM blocks ORDER BY height DESC LIMIT 1';

/**
 * Lowest and highest canonical height with a block time in [$1, $2).
 * A plain MIN/MAX walks the primary key across the whole chain. Consensus lets
 * a block time run at most about two hours ahead, so the lowest height lies
 * within a day of the earliest block time in range, and the highest within a
 * day of the latest; only those two edges are read, from the time index.
 */
const HEIGHTS_SQL = `WITH first AS MATERIALIZED (
    SELECT timestamp AS t FROM blocks WHERE timestamp >= $1::bigint AND timestamp < $2::bigint ORDER BY timestamp LIMIT 1
  ), last AS MATERIALIZED (
    SELECT timestamp AS t FROM blocks WHERE timestamp >= $1::bigint AND timestamp < $2::bigint ORDER BY timestamp DESC LIMIT 1
  ), low AS MATERIALIZED (
    SELECT b.height FROM first f JOIN blocks b ON b.timestamp >= f.t AND b.timestamp < LEAST(f.t + ${DAY_S}, $2::bigint)
  ), high AS MATERIALIZED (
    SELECT b.height FROM last l JOIN blocks b ON b.timestamp <= l.t AND b.timestamp >= GREATEST(l.t - ${DAY_S}, $1::bigint)
  )
  SELECT (SELECT MIN(height) FROM low) AS from_height, (SELECT MAX(height) FROM high) AS to_height`;

const IN_RANGE = `a.address = $1 AND a.block_height BETWEEN $2 AND $3
    AND a.block_time >= $4::bigint AND a.block_time < $5::bigint`;
const NET = '(COALESCE(a.value_out, 0) - COALESCE(a.value_in, 0))';

const TOTALS_SQL = `SELECT COUNT(*)::text AS transactions,
    COALESCE(SUM(a.value_out), 0)::text AS received, COALESCE(SUM(a.value_in), 0)::text AS sent,
    MIN(a.block_height) AS first_height, MAX(a.block_height) AS last_height,
    MIN(a.block_time)::text AS first_time, MAX(a.block_time)::text AS last_time,
    MAX(${NET})::text AS highest, MIN(${NET})::text AS lowest
  FROM address_transactions a WHERE ${IN_RANGE}`;

/** Rows without a block time cannot be placed in a day; they must not vanish from a total. */
const UNDATED_SQL = `SELECT EXISTS (SELECT 1 FROM address_transactions a
  WHERE a.address = $1 AND a.block_height BETWEEN $2 AND $3 AND a.block_time IS NULL) AS undated`;

/** Every transaction tied for each extreme is counted; the newest few are listed. */
const EXTREMES_SQL = `WITH hits AS MATERIALIZED (
    SELECT ${NET} AS net, a.block_height, a.tx_index, a.txid, a.block_time
    FROM address_transactions a WHERE ${IN_RANGE} AND ${NET} = ANY($6::bigint[])
  )
  SELECT g.net::text AS net, g.ties::text AS ties, h.txid, h.block_height, h.block_time::text AS block_time
  FROM (SELECT net, COUNT(*) AS ties FROM hits GROUP BY net) g
  CROSS JOIN LATERAL (
    SELECT * FROM hits WHERE hits.net = g.net
    ORDER BY block_height DESC, tx_index DESC, txid DESC LIMIT ${MAX_LISTED}
  ) h
  ORDER BY g.net, h.block_height DESC, h.tx_index DESC, h.txid DESC`;

function movement(rows, net) {
  const tied = rows.filter(row => row.net === net);
  if (!tied.length) return null;
  return {
    netZat: net,
    transactionCount: Number(tied[0].ties),
    transactions: tied.map(row => ({ txid: row.txid, height: Number(row.block_height), time: Number(row.block_time) })),
  };
}

/**
 * @param {{ connect: () => Promise<{query: Function, release: Function}> }} pool
 * @param {{ address: string, range: ReturnType<typeof parseRange> }} request
 */
async function readAddressActivity(pool, { address, range }) {
  const client = await pool.connect();
  const deadline = Date.now() + TIME_BUDGET_MS;
  const query = (sql, params) => measureRequestTiming('database', () => client.query(sql, params));
  const timed = async (sql, params) => {
    await query(`SET LOCAL statement_timeout = ${Math.max(1, deadline - Date.now())}`);
    return query(sql, params);
  };
  try {
    await query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [tip] } = await timed(TIP_SQL);
    if (!tip) throw new AddressActivityError('Address activity is temporarily unavailable', 'ACTIVITY_UNAVAILABLE', 503);

    const wholeHistory = range.start === null && range.end === null;
    const start = range.start ?? 0;
    // Far beyond any block time, and still exact as a number.
    const end = range.end ?? 2 ** 42;
    let heights = { from_height: 0, to_height: tip.height };
    if (!wholeHistory) ({ rows: [heights] } = await timed(HEIGHTS_SQL, [start, end]));
    const empty = heights.from_height === null;

    const bounds = [address, heights.from_height, heights.to_height];
    const params = [...bounds, start, end];
    let totals = { transactions: '0', received: '0', sent: '0' };
    let extremes = [];
    if (!empty) {
      ({ rows: [totals] } = await timed(TOTALS_SQL, params));
      const { rows: [{ undated }] } = await timed(UNDATED_SQL, bounds);
      let consistent = !undated;
      if (wholeHistory) {
        // The address summary is rebuilt from the same ledger, so over the whole
        // history the two must agree.
        const { rows: [summary] } = await timed(
          'SELECT total_received::text AS received, total_sent::text AS sent, tx_count::text AS transactions FROM addresses WHERE address = $1', [address]);
        const expected = summary ?? { transactions: '0', received: '0', sent: '0' };
        consistent &&= ['transactions', 'received', 'sent'].every(key => expected[key] === totals[key]);
      }
      if (!consistent) {
        // Never log the address; the code is enough to find the class of failure.
        console.error('Address activity consistency check failed');
        throw new AddressActivityError('Address activity is being updated. Retry shortly.', 'ACTIVITY_INCONSISTENT', 503);
      }
      const wanted = [BigInt(totals.highest ?? 0) > 0n && totals.highest, BigInt(totals.lowest ?? 0) < 0n && totals.lowest].filter(Boolean);
      if (wanted.length) ({ rows: extremes } = await timed(EXTREMES_SQL, [...params, wanted]));
    }
    await query('COMMIT');

    const number = value => (value === null || value === undefined ? null : Number(value));
    return {
      basis: 'confirmed',
      snapshotHeight: Number(tip.height),
      snapshotHash: tip.hash,
      range: {
        from: range.from,
        to: range.to,
        fromHeight: number(heights.from_height),
        toHeight: number(heights.to_height),
        // An open-ended range runs to the snapshot tip and keeps growing.
        complete: range.end !== null && Number(tip.timestamp) >= range.end,
      },
      transactionCount: Number(totals.transactions),
      receivedZat: totals.received,
      sentZat: totals.sent,
      netZat: (BigInt(totals.received) - BigInt(totals.sent)).toString(),
      firstHeight: number(totals.first_height),
      firstTime: number(totals.first_time),
      lastHeight: number(totals.last_height),
      lastTime: number(totals.last_time),
      largestNetReceived: BigInt(totals.highest ?? 0) > 0n ? movement(extremes, totals.highest) : null,
      largestNetSent: BigInt(totals.lowest ?? 0) < 0n ? movement(extremes, totals.lowest) : null,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error?.code === '57014') {
      throw new AddressActivityError(
        'This address has too many transactions in this range to summarize within the time limit. Request a shorter range.',
        'ACTIVITY_RANGE_TOO_LARGE',
        503,
      );
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { AddressActivityError, HEIGHTS_SQL, TIME_BUDGET_MS, parseRange, readAddressActivity };
