/**
 * Stats Queries Module
 * Handles complex statistical queries for the Zcash Explorer API
 */

const SHIELDED_TX = '(t.has_sapling OR t.has_orchard OR t.has_ironwood)';

// vin_count and vout_count leave out post-quantum (Bonsai) entries, which only
// version 7 and later can carry, so those versions also check the stored rows.
const NO_PUBLIC_SIDE = `t.vin_count = 0 AND t.vout_count = 0
          AND (COALESCE(t.version, 0) < 7 OR (
            NOT EXISTS (SELECT 1 FROM transaction_inputs i WHERE i.txid = t.txid)
            AND NOT EXISTS (SELECT 1 FROM transaction_outputs o WHERE o.txid = t.txid)
          ))`;

/**
 * Get shielded transaction count since a specific date
 * @param {Object} pool - PostgreSQL pool
 * @param {string} since - ISO date string (e.g., "2024-01-01")
 * @param {Object} options - Optional filters
 * @returns {Object} Shielded transaction statistics
 */
async function getShieldedCountSince(pool, since, options = {}) {
  const sinceDate = new Date(since);

  if (isNaN(sinceDate.getTime())) {
    throw new Error('Invalid date format. Use ISO format: YYYY-MM-DD');
  }

  // Convert to Unix timestamp (seconds)
  const sinceTimestamp = Math.floor(sinceDate.getTime() / 1000);

  // Main query: count shielded transactions with breakdown
  const query = `
    WITH shielded_txs AS (
      SELECT
        t.block_time,
        COALESCE(t.has_sapling, false) AS has_sapling,
        COALESCE(t.has_orchard, false) AS has_orchard,
        COALESCE(t.has_ironwood, false) AS has_ironwood,
        t.is_coinbase IS NOT TRUE
          AND ${NO_PUBLIC_SIDE}
          AND (
            (t.sapling_spend_count > 0 AND t.sapling_output_count > 0)
            OR t.orchard_actions > 0
            OR t.ironwood_actions > 0
          ) AS is_fully_shielded
      FROM transactions t
      JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
      WHERE t.block_time >= $1
        AND ${SHIELDED_TX}
    )
    SELECT
      COUNT(*) as total_shielded,
      COUNT(*) FILTER (WHERE has_sapling AND NOT has_orchard AND NOT has_ironwood) as sapling_only,
      COUNT(*) FILTER (WHERE has_orchard AND NOT has_sapling AND NOT has_ironwood) as orchard_only,
      COUNT(*) FILTER (WHERE has_ironwood AND NOT has_sapling AND NOT has_orchard) as ironwood_only,
      COUNT(*) FILTER (WHERE has_sapling AND has_orchard AND NOT has_ironwood) as both_pools,
      COUNT(*) FILTER (WHERE has_ironwood AND (has_sapling OR has_orchard)) as ironwood_mixed,
      COUNT(*) FILTER (WHERE is_fully_shielded) as fully_shielded,
      MIN(block_time) as first_tx_time,
      MAX(block_time) as last_tx_time
    FROM shielded_txs
  `;

  const result = await pool.query(query, [sinceTimestamp]);
  const row = result.rows[0];

  return {
    since: since,
    queriedAt: new Date().toISOString(),
    totalShielded: parseInt(row.total_shielded) || 0,
    breakdown: {
      saplingOnly: parseInt(row.sapling_only) || 0,
      orchardOnly: parseInt(row.orchard_only) || 0,
      ironwoodOnly: parseInt(row.ironwood_only) || 0,
      bothPools: parseInt(row.both_pools) || 0,
      ironwoodMixed: parseInt(row.ironwood_mixed) || 0,
    },
    fullyShielded: parseInt(row.fully_shielded) || 0,
    partiallyShielded: (parseInt(row.total_shielded) || 0) - (parseInt(row.fully_shielded) || 0),
    timeRange: {
      firstTx: row.first_tx_time ? new Date(row.first_tx_time * 1000).toISOString() : null,
      lastTx: row.last_tx_time ? new Date(row.last_tx_time * 1000).toISOString() : null,
    }
  };
}

/**
 * Get shielded transaction count - simplified version (faster)
 * @param {Object} pool - PostgreSQL pool
 * @param {string} since - ISO date string
 * @returns {Object} Basic count
 */
async function getShieldedCountSimple(pool, since) {
  const sinceDate = new Date(since);

  if (isNaN(sinceDate.getTime())) {
    throw new Error('Invalid date format. Use ISO format: YYYY-MM-DD');
  }

  // Convert to Unix timestamp (seconds)
  const sinceTimestamp = Math.floor(sinceDate.getTime() / 1000);

  const query = `
    SELECT COUNT(*) as total
    FROM transactions t
    JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
    WHERE t.block_time >= $1
      AND ${SHIELDED_TX}
  `;

  const result = await pool.query(query, [sinceTimestamp]);

  return {
    since: since,
    totalShielded: parseInt(result.rows[0].total) || 0,
  };
}

/**
 * Get daily shielded transaction counts for a date range
 * @param {Object} pool - PostgreSQL pool
 * @param {string} since - Start date (ISO format)
 * @param {string} until - End date (ISO format, optional - defaults to now)
 * @returns {Array} Daily counts
 */
async function getShieldedCountDaily(pool, since, until = null) {
  const sinceDate = new Date(since);
  const untilDate = until ? new Date(until) : new Date();

  if (isNaN(sinceDate.getTime())) {
    throw new Error('Invalid start date format. Use ISO format: YYYY-MM-DD');
  }

  // Convert to Unix timestamps (seconds)
  const sinceTimestamp = Math.floor(sinceDate.getTime() / 1000);
  const untilTimestamp = Math.floor(untilDate.getTime() / 1000);

  const query = `
    SELECT
      TO_CHAR(TO_TIMESTAMP(t.block_time) AT TIME ZONE 'UTC', 'YYYY-MM-DD') as date,
      COUNT(*) as count
    FROM transactions t
    JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
    WHERE t.block_time >= $1
      AND t.block_time < $2
      AND ${SHIELDED_TX}
    GROUP BY date
    ORDER BY date ASC
  `;

  const result = await pool.query(query, [sinceTimestamp, untilTimestamp]);

  return {
    since: since,
    until: untilDate.toISOString().split('T')[0],
    totalDays: result.rows.length,
    totalShielded: result.rows.reduce((sum, r) => sum + parseInt(r.count), 0),
    daily: result.rows.map(r => ({
      date: r.date,
      count: parseInt(r.count),
    })),
  };
}

module.exports = {
  getShieldedCountSince,
  getShieldedCountSimple,
  getShieldedCountDaily,
};
