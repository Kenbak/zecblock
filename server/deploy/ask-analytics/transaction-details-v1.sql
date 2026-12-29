\set ON_ERROR_STOP on
-- Additive dedicated-store migration: per-transaction version, expiry height and
-- component counts (transparent-data.md). Apply BEFORE
-- transaction-details-source-v1.sql: a published column without its destination
-- column stops apply, and disable_on_error halts all research.
-- Adds seven nullable integer columns to the replicated public.transactions and
-- appends them to analytics_public.transactions_query. The reader keeps its
-- existing view grant. Rows already on the store read NULL (unknown) until the
-- backfill; after it only expiry_height may be NULL, for transactions mined
-- before Overwinter (height 347,500), which have no such field.
-- Rollback: transparent-data.md (source first, then transaction-details-v1-rollback.sql).
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN
 IF current_database()<>'ask_analytics' OR pg_is_in_recovery()
 OR current_setting('server_version_num')::integer NOT BETWEEN 160000 AND 169999
 OR NOT EXISTS(SELECT FROM analytics_meta.identity WHERE store_kind='logical_public_core' AND schema_version=1)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR to_regclass('public.transactions') IS NULL OR to_regclass('analytics_public.transactions_query') IS NULL
 OR EXISTS(SELECT FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('version','expiry_height','vin_count','vout_count','sapling_spend_count','sapling_output_count','sprout_joinsplit_count') AND NOT attisdropped)
 OR (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute WHERE attrelid='analytics_public.transactions_query'::regclass AND attnum>0 AND NOT attisdropped)
    IS DISTINCT FROM ARRAY['txid','height','timestamp','miner','shielded','orchard','ironwood','sapling','bytes','fees','orchard_actions','ironwood_actions']
 THEN RAISE EXCEPTION 'Dedicated store with transaction actions and no transaction details required';END IF;
END$$;
SET LOCAL ROLE analytics_owner;
-- Same names and type as the reviewed source columns. Metadata-only: no rewrite.
ALTER TABLE public.transactions ADD COLUMN version integer,ADD COLUMN expiry_height integer,ADD COLUMN vin_count integer,ADD COLUMN vout_count integer,ADD COLUMN sapling_spend_count integer,ADD COLUMN sapling_output_count integer,ADD COLUMN sprout_joinsplit_count integer;
RESET ROLE;
GRANT SELECT(version,expiry_height,vin_count,vout_count,sapling_spend_count,sapling_output_count,sprout_joinsplit_count) ON public.transactions TO ask_public_view_owner;
SET LOCAL ROLE ask_public_view_owner;
-- transaction-actions-v1.sql definition, seven columns appended.
CREATE OR REPLACE VIEW analytics_public.transactions_query WITH(security_barrier=true) AS SELECT t.txid,t.block_height AS height,t.block_time AS timestamp,b.miner_address AS miner,(t.has_sapling OR t.has_orchard OR t.has_ironwood OR t.has_sprout) AS shielded,t.has_orchard AS orchard,t.has_ironwood AS ironwood,t.has_sapling AS sapling,t.size AS bytes,t.fee AS fees,CASE WHEN t.has_orchard IS FALSE THEN 0 ELSE t.orchard_actions END AS orchard_actions,CASE WHEN t.has_ironwood IS FALSE THEN 0 ELSE t.ironwood_actions END AS ironwood_actions,t.version,t.expiry_height,t.vin_count AS inputs,t.vout_count AS outputs,t.sapling_spend_count AS sapling_spends,t.sapling_output_count AS sapling_outputs,t.sprout_joinsplit_count AS sprout_joinsplits FROM public.transactions t CROSS JOIN analytics_public.coverage c LEFT JOIN public.blocks b ON b.height=t.block_height WHERE c.ready AND t.block_height BETWEEN c.covered_from AND c.covered_through AND t.is_coinbase=false;
RESET ROLE;
COMMIT;
