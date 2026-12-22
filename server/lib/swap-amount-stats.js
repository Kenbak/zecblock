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
      SELECT $1::date, source_chain, source_token, amount_bucket, swap_count, total_volume_usd FROM next
      ON CONFLICT (date, source_chain, source_token, amount_bucket) DO UPDATE SET
        swap_count = EXCLUDED.swap_count, total_volume_usd = EXCLUDED.total_volume_usd
      WHERE (s.swap_count, s.total_volume_usd) IS DISTINCT FROM (EXCLUDED.swap_count, EXCLUDED.total_volume_usd)
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM removed)::int AS removed, (SELECT count(*) FROM written)::int AS written
  `, [date, rows.map(r => r.chain), rows.map(r => r.token), rows.map(r => r.bucket),
    rows.map(r => r.count), rows.map(r => r.usd)]);
  return result.rows[0];
}

module.exports = { replaceAmountStats };
