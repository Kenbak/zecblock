'use strict';

/**
 * Replace one day of swap_amount_stats_daily in a single statement: rows that
 * vanished are deleted, new or different rows are written, equal rows are left
 * alone. Readers never see a partly rebuilt day.
 * `buckets` is [{ chain, token, bucket, count, usd }]; when two clusters round
 * to the same bucket the last one wins, as the previous row-by-row upsert did.
 */
async function replaceAmountStats(db, date, buckets) {
  const unique = new Map();
  for (const b of buckets) unique.set(JSON.stringify([b.chain, b.token, Number(b.bucket)]), b);
  const rows = [...unique.values()];
  const result = await db.query(`
    WITH next AS MATERIALIZED (
      SELECT * FROM unnest($2::text[], $3::text[], $4::numeric[], $5::int[], $6::numeric[])
        AS n(source_chain, source_token, amount_bucket, swap_count, total_volume_usd)
    ), removed AS (
      DELETE FROM swap_amount_stats_daily s WHERE s.date = $1::date AND NOT EXISTS (
        SELECT 1 FROM next n WHERE n.source_chain = s.source_chain
          AND n.source_token = s.source_token AND n.amount_bucket = s.amount_bucket)
      RETURNING 1
    ), written AS (
      INSERT INTO swap_amount_stats_daily AS s
        (date, source_chain, source_token, amount_bucket, swap_count, total_volume_usd)
      SELECT $1::date, source_chain, source_token, amount_bucket, swap_count, total_volume_usd FROM next n
      -- ON CONFLICT locks, and so writes, every row it meets: leave equal rows out first.
      WHERE NOT EXISTS (SELECT 1 FROM swap_amount_stats_daily e WHERE e.date = $1::date
        AND e.source_chain = n.source_chain AND e.source_token = n.source_token AND e.amount_bucket = n.amount_bucket
        AND (e.swap_count, e.total_volume_usd) IS NOT DISTINCT FROM (n.swap_count, n.total_volume_usd))
      ON CONFLICT (date, source_chain, source_token, amount_bucket) DO UPDATE SET
        swap_count = EXCLUDED.swap_count, total_volume_usd = EXCLUDED.total_volume_usd
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM removed)::int AS removed, (SELECT count(*) FROM written)::int AS written
  `, [date, rows.map(r => r.chain), rows.map(r => r.token), rows.map(r => r.bucket),
    rows.map(r => r.count), rows.map(r => r.usd)]);
  return result.rows[0];
}

/** True when upserting this swap would leave the stored row exactly as it is. */
async function isSwapStored(db, row, matched) {
  const result = await db.query(`
    SELECT 1 FROM cross_chain_swaps s WHERE s.deposit_address = $1
      AND (s.status, s.source_tx_hashes, s.dest_tx_hashes, s.near_tx_hashes)
        IS NOT DISTINCT FROM ($2::text, $3::text[], $4::text[], $5::text[])
      AND ($6::text IS NULL OR s.zec_txid IS NOT DISTINCT FROM $6::text)
      AND (s.matched OR s.matched IS NOT DISTINCT FROM $7::boolean)
      AND ($8::text IS NULL OR s.raw_origin_asset IS NOT DISTINCT FROM $8::text)
      AND ($9::text IS NULL OR s.raw_dest_asset IS NOT DISTINCT FROM $9::text)`,
  [row.deposit_address, row.status, row.source_tx_hashes, row.dest_tx_hashes, row.near_tx_hashes,
    row.zec_txid || null, matched, row.raw_origin_asset || null, row.raw_dest_asset || null]);
  return result.rows.length > 0;
}

module.exports = { replaceAmountStats, isSwapStored };
