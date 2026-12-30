\set ON_ERROR_STOP on
-- Reverses pool-balances-source-v1.sql only. Run before the destination rollback,
-- then note pg_current_wal_lsn() for pool-balances-v1-rollback.sql.
BEGIN;
SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='5s';
DO $$BEGIN
 IF current_database()<>'zcash_explorer_mainnet' OR pg_is_in_recovery()
 OR (SELECT array_agg(a::text ORDER BY a::text COLLATE "C") FROM pg_publication_tables p CROSS JOIN unnest(p.attnames) a WHERE p.pubname='ask_public_core_v1' AND p.schemaname='public' AND p.tablename='transactions')
    IS DISTINCT FROM ARRAY['block_hash','block_height','block_time','expiry_height','fee','has_ironwood','has_orchard','has_sapling','has_sprout','ironwood_actions','is_coinbase','orchard_actions','sapling_output_count','sapling_spend_count','size','sprout_joinsplit_count','txid','value_balance_ironwood','value_balance_orchard','value_balance_sapling','value_balance_sprout','version','vin_count','vout_count']
 THEN RAISE EXCEPTION 'Published pool values required'; END IF;
END$$;
ALTER PUBLICATION ask_public_core_v1 DROP TABLE public.transactions;
ALTER PUBLICATION ask_public_core_v1 ADD TABLE public.transactions(txid,block_height,block_hash,size,fee,value_balance_orchard,is_coinbase,block_time,has_sapling,has_orchard,has_sprout,has_ironwood,value_balance_ironwood,orchard_actions,ironwood_actions,version,expiry_height,vin_count,vout_count,sapling_spend_count,sapling_output_count,sprout_joinsplit_count);
REVOKE SELECT(value_balance_sapling,value_balance_sprout) ON public.transactions FROM ask_core_replicator;
COMMIT;
