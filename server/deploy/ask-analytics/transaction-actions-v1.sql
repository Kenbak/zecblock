\set ON_ERROR_STOP on
-- Additive dedicated-store migration: per-transaction Orchard and Ironwood
-- action counts (transaction-actions.md). Apply BEFORE
-- transaction-actions-source-v1.sql: a published column without its destination
-- column stops apply, and disable_on_error halts all research.
-- Adds two nullable integer columns to the replicated public.transactions and
-- appends them, at the end, to analytics_public.transactions and
-- analytics_public.transactions_query. The reader keeps its existing view grants;
-- no new relation becomes readable.
-- A count is the number of Orchard or Ironwood actions in one transaction. A
-- transaction without that pool's component has 0 by the source's definition
-- (has_orchard is orchard_actions>0, has_ironwood is ironwood_actions>0), so the
-- views derive 0 when the flag is false and only flagged rows need the backfill.
-- A flagged row still NULL is unknown, never zero.
-- Rollback: see transaction-actions.md (source first, then
-- transaction-actions-v1-rollback.sql).
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN
 IF current_database()<>'ask_analytics' OR pg_is_in_recovery()
 OR current_setting('server_version_num')::integer NOT BETWEEN 160000 AND 169999
 OR NOT EXISTS(SELECT FROM analytics_meta.identity WHERE store_kind='logical_public_core' AND schema_version=1)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR to_regclass('public.transactions') IS NULL OR to_regclass('analytics_public.transactions_query') IS NULL
 OR EXISTS(SELECT FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('orchard_actions','ironwood_actions') AND NOT attisdropped)
 -- The views must still have the reviewed columns this file re-creates.
 OR (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute WHERE attrelid='analytics_public.transactions'::regclass AND attnum>0 AND NOT attisdropped)
    IS DISTINCT FROM ARRAY['txid','block_height','block_hash','block_time','is_coinbase','fee','size','has_sapling','has_orchard','has_ironwood','has_sprout','value_balance_orchard','value_balance_ironwood']
 OR (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute WHERE attrelid='analytics_public.transactions_query'::regclass AND attnum>0 AND NOT attisdropped)
    IS DISTINCT FROM ARRAY['txid','height','timestamp','miner','shielded','orchard','ironwood','sapling','bytes','fees']
 THEN RAISE EXCEPTION 'Dedicated store with the reviewed transaction views and no action columns required';END IF;
END$$;
SET LOCAL ROLE analytics_owner;
-- Same names and type as the reviewed source columns. Metadata-only: no rewrite.
ALTER TABLE public.transactions ADD COLUMN orchard_actions integer,ADD COLUMN ironwood_actions integer;
RESET ROLE;
GRANT SELECT(orchard_actions,ironwood_actions) ON public.transactions TO ask_public_view_owner;
SET LOCAL ROLE ask_public_view_owner;
-- subscriber-core-v1.sql definition, two columns appended.
CREATE OR REPLACE VIEW analytics_public.transactions WITH(security_barrier=true) AS
 SELECT t.txid,t.block_height,t.block_hash,t.block_time,t.is_coinbase,t.fee,t.size,
  t.has_sapling,t.has_orchard,t.has_ironwood,t.has_sprout,t.value_balance_orchard,t.value_balance_ironwood,
  CASE WHEN t.has_orchard IS FALSE THEN 0 ELSE t.orchard_actions END AS orchard_actions,
  CASE WHEN t.has_ironwood IS FALSE THEN 0 ELSE t.ironwood_actions END AS ironwood_actions
 FROM public.transactions t JOIN analytics_public.blocks b
  ON b.height=t.block_height AND b.hash=t.block_hash AND b.timestamp=t.block_time;
-- core-query-views-v1.sql definition, two columns appended.
CREATE OR REPLACE VIEW analytics_public.transactions_query WITH(security_barrier=true) AS SELECT t.txid,t.block_height AS height,t.block_time AS timestamp,b.miner_address AS miner,(t.has_sapling OR t.has_orchard OR t.has_ironwood OR t.has_sprout) AS shielded,t.has_orchard AS orchard,t.has_ironwood AS ironwood,t.has_sapling AS sapling,t.size AS bytes,t.fee AS fees,CASE WHEN t.has_orchard IS FALSE THEN 0 ELSE t.orchard_actions END AS orchard_actions,CASE WHEN t.has_ironwood IS FALSE THEN 0 ELSE t.ironwood_actions END AS ironwood_actions FROM public.transactions t CROSS JOIN analytics_public.coverage c LEFT JOIN public.blocks b ON b.height=t.block_height WHERE c.ready AND t.block_height BETWEEN c.covered_from AND c.covered_through AND t.is_coinbase=false;
RESET ROLE;
COMMIT;
