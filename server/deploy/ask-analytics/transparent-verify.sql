\set ON_ERROR_STOP on
-- Read-only check for transparent-data.md. Run the same file with the same
-- bounds on the mainnet standby and on the store; every column must match:
--   psql -X -d <db> -v lo=<height> -v hi=<height> -f transparent-verify.sql
-- output_gap and input_gap must be 0 on both, and missing_counts too. The
-- checksums cover every replicated value, so equal rows with a different value
-- are caught. hi must be a few blocks below the store's covered height.
BEGIN READ ONLY;
SET LOCAL statement_timeout='600s';SET LOCAL enable_hashjoin=off;SET LOCAL enable_mergejoin=off;SET LOCAL jit=off;
SELECT :lo::bigint AS lo,:hi::bigint AS hi,count(*) AS transactions,
 count(*) FILTER(WHERE t.vin_count IS NULL OR t.vout_count IS NULL) AS missing_counts,
 coalesce(sum(o.n),0) AS outputs,coalesce(sum(o.n-t.vout_count),0) AS output_gap,
 coalesce(sum(i.n),0) AS inputs,coalesce(sum(i.n-CASE WHEN t.is_coinbase THEN 0 ELSE t.vin_count END),0) AS input_gap,
 coalesce(sum(o.value),0) AS output_zat,coalesce(sum(i.value),0) AS input_zat,
 sum(hashtextextended(concat_ws('|',t.txid,coalesce(t.version::text,'-'),coalesce(t.expiry_height::text,'-'),coalesce(t.vin_count::text,'-'),coalesce(t.vout_count::text,'-'),coalesce(t.sapling_spend_count::text,'-'),coalesce(t.sapling_output_count::text,'-'),coalesce(t.sprout_joinsplit_count::text,'-')),0)::numeric) AS transaction_checksum,
 sum(o.checksum) AS output_checksum,sum(i.checksum) AS input_checksum
FROM public.transactions t
CROSS JOIN LATERAL(SELECT count(*) AS n,sum(value) AS value,
  sum(hashtextextended(concat_ws('|',vout_index,coalesce(value::text,'-'),coalesce(address,'-'),coalesce(script_type,'-'),txid),0)::numeric) AS checksum
  FROM public.transaction_outputs WHERE txid=t.txid) o
CROSS JOIN LATERAL(SELECT count(*) AS n,sum(value) AS value,
  sum(hashtextextended(concat_ws('|',vout_index,coalesce(prev_txid,'-'),coalesce(prev_vout::text,'-'),coalesce(address,'-'),coalesce(value::text,'-'),txid),0)::numeric) AS checksum
  FROM public.transaction_inputs WHERE txid=t.txid) i
WHERE t.block_height BETWEEN :lo AND :hi;
ROLLBACK;
