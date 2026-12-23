'use strict';
// Per-pool totals of completed UTC days (migration 067). Reading a coinbase tag
// costs a regular-expression pass over every block, about 25 seconds for the
// whole chain, so finished days are summarized once and only the days after the
// last summary are read from blocks.
const { POOL_BY_TAG, getAddressPoolName, getUnnamedPoolTagSql } = require('../mining-pools');

const DAY = 86400;
const TAG_SQL = getUnnamedPoolTagSql('miner_address', 'coinbase_hex');
const GROUP_COLUMNS = `miner_address, ${TAG_SQL} AS pool_tag, COUNT(*)::int AS block_count,
  SUM(total_fees)::text AS total_fees_zat, MIN(timestamp)::bigint AS first_block_ts, MAX(timestamp)::bigint AS last_block_ts`;
// $1 inclusive, $2 exclusive, Unix seconds.
const RANGE_SQL = `SELECT ${GROUP_COLUMNS} FROM blocks WHERE timestamp >= $1 AND timestamp < $2 GROUP BY miner_address, pool_tag`;

function poolName(address, tag) {
  return getAddressPoolName(address) || POOL_BY_TAG[tag]?.name || 'Unknown';
}

/**
 * Grouped block rows of one day -> { counts: {pool: blocks}, details: [...] }.
 * Blocks no pool is known for share one row without an address, so a stored day
 * never lists unattributed miners.
 */
function summarizeDay(rows) {
  const counts = {}, details = new Map();
  for (const row of rows) {
    const name = poolName(row.miner_address, row.pool_tag), blocks = Number(row.block_count);
    counts[name] = (counts[name] || 0) + blocks;
    const known = name !== 'Unknown';
    const address = known ? row.miner_address ?? null : null, tag = known ? row.pool_tag ?? null : null;
    const key = `${address}\n${tag}`, first = Number(row.first_block_ts), last = Number(row.last_block_ts);
    const entry = details.get(key) || { address, tag, blocks: 0, fees_zat: '0', first_ts: first, last_ts: last };
    entry.blocks += blocks;
    entry.fees_zat = (BigInt(entry.fees_zat) + BigInt(row.total_fees_zat ?? 0)).toString();
    entry.first_ts = Math.min(entry.first_ts, first);
    entry.last_ts = Math.max(entry.last_ts, last);
    details.set(key, entry);
  }
  return { counts, details: [...details.values()] };
}

async function hasPoolDetails(client) {
  const { rows } = await client.query(`SELECT EXISTS (SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('analytics_history_daily') AND attname = 'mining_pool_details' AND NOT attisdropped) AS available`);
  return rows[0]?.available === true;
}

/**
 * All-time rows in the shape of the grouped block query, or null when the
 * summaries do not cover every day since the first block (the caller then
 * reads blocks). A summary counts only while its anchor block is canonical.
 */
async function allTimePoolRows(pool) {
  if (!await hasPoolDetails(pool)) return null;
  const { rows: [c] } = await pool.query(`
    SELECT COUNT(*)::int AS days, COUNT(a.mining_pool_details)::int AS ready, COUNT(b.height)::int AS canonical,
      (MAX(a.date) - (to_timestamp((SELECT timestamp FROM blocks ORDER BY height LIMIT 1)) AT TIME ZONE 'UTC')::date + 1)::int AS expected,
      MAX(a.date)::text AS last
    FROM analytics_history_daily a LEFT JOIN blocks b ON b.height = a.anchor_height AND b.hash = a.anchor_hash`);
  if (!c?.days || c.ready !== c.days || c.canonical !== c.days || c.expected !== c.days) return null;
  const { rows } = await pool.query(`
    SELECT miner_address, pool_tag, SUM(block_count)::text AS block_count, SUM(total_fees_zat::numeric)::text AS total_fees_zat,
      MIN(first_block_ts)::text AS first_block_ts, MAX(last_block_ts)::text AS last_block_ts
    FROM (
      SELECT d.address AS miner_address, d.tag AS pool_tag, d.blocks AS block_count, d.fees_zat AS total_fees_zat,
        d.first_ts AS first_block_ts, d.last_ts AS last_block_ts
      FROM analytics_history_daily a CROSS JOIN LATERAL jsonb_to_recordset(a.mining_pool_details)
        AS d(address text, tag text, blocks int, fees_zat text, first_ts bigint, last_ts bigint)
      WHERE a.date <= $1::date
      UNION ALL
      (SELECT ${GROUP_COLUMNS} FROM blocks WHERE timestamp >= $2 GROUP BY miner_address, pool_tag)
    ) parts GROUP BY miner_address, pool_tag ORDER BY SUM(block_count) DESC`,
  [c.last, Date.parse(`${c.last}T00:00:00Z`) / 1000 + DAY]);
  return rows;
}

module.exports = { RANGE_SQL, TAG_SQL, summarizeDay, hasPoolDetails, allTimePoolRows };
