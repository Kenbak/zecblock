\set ON_ERROR_STOP on
-- Mainnet publisher: adds seven reviewed columns to the published
-- public.transactions column list. Real production metadata change; owner
-- approval only. Apply transaction-details-v1.sql on the analytics store FIRST.
-- No source rows, writers, indexer or API change. As in
-- transaction-actions-source-v1.sql, the table is dropped and re-added in one
-- transaction, so the subscriber never sees it unpublished: no REFRESH
-- PUBLICATION and no re-copy. Rows already replicated keep NULL until the
-- backfill. Rollback: transaction-details-source-v1-rollback.sql.
BEGIN;
SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='5s';
DO $$BEGIN
 IF current_database()<>'zcash_explorer_mainnet' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_publication WHERE pubname='ask_public_core_v1' AND NOT puballtables)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ask_core_replicator' AND rolreplication AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole)
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('version','expiry_height','vin_count','vout_count','sapling_spend_count','sapling_output_count','sprout_joinsplit_count') AND atttypid='integer'::regtype AND NOT attisdropped)<>7
 -- The reviewed 15 columns, no row filter.
 OR (SELECT array_agg(a::text ORDER BY a) FROM pg_publication_tables p CROSS JOIN unnest(p.attnames) a WHERE p.pubname='ask_public_core_v1' AND p.schemaname='public' AND p.tablename='transactions')
    IS DISTINCT FROM ARRAY['block_hash','block_height','block_time','fee','has_ironwood','has_orchard','has_sapling','has_sprout','ironwood_actions','is_coinbase','orchard_actions','size','txid','value_balance_ironwood','value_balance_orchard']
 OR EXISTS(SELECT FROM pg_publication_tables WHERE pubname='ask_public_core_v1' AND schemaname='public' AND tablename='transactions' AND rowfilter IS NOT NULL)
 THEN RAISE EXCEPTION 'Existing reviewed mainnet source feed with transaction actions and no details required'; END IF;
END$$;
GRANT SELECT(version,expiry_height,vin_count,vout_count,sapling_spend_count,sapling_output_count,sprout_joinsplit_count) ON public.transactions TO ask_core_replicator;
ALTER PUBLICATION ask_public_core_v1 DROP TABLE public.transactions;
ALTER PUBLICATION ask_public_core_v1 ADD TABLE public.transactions(txid,block_height,block_hash,size,fee,value_balance_orchard,is_coinbase,block_time,has_sapling,has_orchard,has_sprout,has_ironwood,value_balance_ironwood,orchard_actions,ironwood_actions,version,expiry_height,vin_count,vout_count,sapling_spend_count,sapling_output_count,sprout_joinsplit_count);
COMMIT;
