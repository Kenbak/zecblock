\set ON_ERROR_STOP on
-- Mainnet publisher: adds the Sapling and Sprout value balances to the published
-- public.transactions column list (pool-balances.md). Real production metadata
-- change; owner approval only. Apply pool-balances-v1.sql on the store FIRST.
-- As in transaction-details-source-v1.sql, the table is dropped and re-added in
-- one transaction: no REFRESH PUBLICATION and no re-copy.
-- Rollback: pool-balances-source-v1-rollback.sql.
BEGIN;
SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='5s';
DO $$BEGIN
 IF current_database()<>'zcash_explorer_mainnet' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_publication WHERE pubname='ask_public_core_v1' AND NOT puballtables)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ask_core_replicator' AND rolreplication AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole)
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('value_balance_sapling','value_balance_sprout') AND atttypid='bigint'::regtype AND NOT attisdropped)<>2
 -- The reviewed 22 columns, no row filter.
 OR (SELECT array_agg(a::text ORDER BY a::text COLLATE "C") FROM pg_publication_tables p CROSS JOIN unnest(p.attnames) a WHERE p.pubname='ask_public_core_v1' AND p.schemaname='public' AND p.tablename='transactions')
    IS DISTINCT FROM ARRAY['block_hash','block_height','block_time','expiry_height','fee','has_ironwood','has_orchard','has_sapling','has_sprout','ironwood_actions','is_coinbase','orchard_actions','sapling_output_count','sapling_spend_count','size','sprout_joinsplit_count','txid','value_balance_ironwood','value_balance_orchard','version','vin_count','vout_count']
 OR EXISTS(SELECT FROM pg_publication_tables WHERE pubname='ask_public_core_v1' AND schemaname='public' AND tablename='transactions' AND rowfilter IS NOT NULL)
 THEN RAISE EXCEPTION 'Existing reviewed mainnet source feed with transaction details and no pool values required'; END IF;
END$$;
GRANT SELECT(value_balance_sapling,value_balance_sprout) ON public.transactions TO ask_core_replicator;
ALTER PUBLICATION ask_public_core_v1 DROP TABLE public.transactions;
ALTER PUBLICATION ask_public_core_v1 ADD TABLE public.transactions(txid,block_height,block_hash,size,fee,value_balance_orchard,is_coinbase,block_time,has_sapling,has_orchard,has_sprout,has_ironwood,value_balance_ironwood,orchard_actions,ironwood_actions,version,expiry_height,vin_count,vout_count,sapling_spend_count,sapling_output_count,sprout_joinsplit_count,value_balance_sapling,value_balance_sprout);
COMMIT;
