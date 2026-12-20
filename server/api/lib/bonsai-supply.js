'use strict';

/**
 * The post-quantum (Bonsai, NU8) supply: the sum of unspent `pq_bonsai`
 * outputs (migration 054's partial index), in exact zatoshis.
 *
 * Every endpoint that reports this figure reads it here, so the pool
 * overview, the exposure summary and today's point of the supply history
 * agree. It is computed once per indexed tip and shared until the next block;
 * without a known tip it is reused for at most 30 seconds.
 */

const SQL = `
  SELECT COALESCE(SUM(value), 0)::text AS zat,
         COUNT(*)::bigint AS outputs,
         COUNT(DISTINCT address)::bigint AS addresses
  FROM transaction_outputs
  WHERE script_type = 'pq_bonsai' AND spent = false`;

const NO_TIP_MAX_AGE_MS = 30_000;
const state = new WeakMap();

/**
 * @returns {Promise<{ zat: string, outputs: number, addresses: number, height: number | null }>}
 */
function bonsaiSupply(pool, tipHeight, now = Date.now()) {
  const height = Number.isSafeInteger(tipHeight) && tipHeight > 0 ? tipHeight : null;
  const entry = state.get(pool);
  if (entry && entry.height === height && (height !== null || now - entry.at < NO_TIP_MAX_AGE_MS)) return entry.promise;
  const promise = pool.query(SQL).then(({ rows }) => ({
    zat: String(rows[0]?.zat ?? '0'),
    outputs: Number(rows[0]?.outputs ?? 0),
    addresses: Number(rows[0]?.addresses ?? 0),
    height,
  }));
  state.set(pool, { height, at: now, promise });
  // A failed read is not reused.
  promise.catch(() => { if (state.get(pool)?.promise === promise) state.delete(pool); });
  return promise;
}

// How concentrated the Bonsai balance is: the ten largest Bonsai addresses
// by unspent balance (ties by address, so the order is stable). Read from
// migration 054's partial index like the supply sum; the caller caches it
// per tip.
const TOP_ADDRESSES_SQL = `
  SELECT address, SUM(value)::text AS zat, COUNT(*)::int AS outputs
  FROM transaction_outputs
  WHERE script_type = 'pq_bonsai' AND spent = false AND address IS NOT NULL
  GROUP BY address
  ORDER BY SUM(value) DESC, address
  LIMIT $1`;
const TOP_ADDRESS_LIMIT = 10;

/** @returns {Promise<Array<{ address: string, balance: string, output_count: number }>>} */
async function bonsaiTopAddresses(pool, limit = TOP_ADDRESS_LIMIT) {
  const { rows } = await pool.query(TOP_ADDRESSES_SQL, [limit]);
  return rows.map(r => ({ address: String(r.address), balance: String(r.zat), output_count: Number(r.outputs) }));
}

module.exports = { bonsaiSupply, bonsaiTopAddresses, BONSAI_SUPPLY_SQL: SQL, BONSAI_TOP_ADDRESS_LIMIT: TOP_ADDRESS_LIMIT };
