\set ON_ERROR_STOP on
-- Read-only transaction-actions.md check. Run the same file on mainnet
-- (zcash_explorer_mainnet) and on the store (ask_analytics) with the same bound:
--   psql -X -d <db> -v through=<height> -f transaction-actions-verify.sql
-- Pick a height the store covers and both sides hold, a few blocks below
-- analytics_meta.sync_state.covered_through. Every column must match between the
-- two outputs, and flagged_missing and unflagged_nonzero must be 0 on both.
-- Counts of transactions exclude coinbase; action sums include it.
BEGIN READ ONLY;
SET LOCAL statement_timeout='300s';
DO $$BEGIN
 IF current_database() NOT IN('zcash_explorer_mainnet','ask_analytics')
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('orchard_actions','ironwood_actions') AND NOT attisdropped)<>2
 THEN RAISE EXCEPTION 'Mainnet source or analytics store with transaction actions required';END IF;
END$$;
SELECT current_database() AS database,:through::bigint AS through,
 count(*) FILTER (WHERE has_orchard AND NOT is_coinbase) AS orchard_txs,
 count(*) FILTER (WHERE has_orchard AND NOT is_coinbase AND orchard_actions>0) AS orchard_txs_with_actions,
 count(*) FILTER (WHERE has_ironwood AND NOT is_coinbase) AS ironwood_txs,
 count(*) FILTER (WHERE has_ironwood AND NOT is_coinbase AND ironwood_actions>0) AS ironwood_txs_with_actions,
 min(block_height) FILTER (WHERE has_ironwood AND NOT is_coinbase) AS first_ironwood_height,
 count(*) FILTER (WHERE (has_orchard AND orchard_actions IS NULL) OR (has_ironwood AND ironwood_actions IS NULL)) AS flagged_missing,
 count(*) FILTER (WHERE (has_orchard IS FALSE AND coalesce(orchard_actions,0)<>0) OR (has_ironwood IS FALSE AND coalesce(ironwood_actions,0)<>0)) AS unflagged_nonzero,
 coalesce(sum(orchard_actions) FILTER (WHERE has_orchard),0) AS orchard_actions,
 coalesce(sum(ironwood_actions) FILTER (WHERE has_ironwood),0) AS ironwood_actions
FROM public.transactions WHERE block_height<=:through;
ROLLBACK;
