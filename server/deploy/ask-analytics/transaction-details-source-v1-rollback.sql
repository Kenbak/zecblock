\set ON_ERROR_STOP on
-- Reverses transaction-details-source-v1.sql only. Run before the destination
-- rollback, then note pg_current_wal_lsn() for transaction-details-v1-rollback.sql.
BEGIN;
SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='5s';
DO $$BEGIN
 IF current_database()<>'zcash_explorer_mainnet' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_publication_tables WHERE pubname='ask_public_core_v1' AND schemaname='public' AND tablename='transactions' AND attnames::text[]@>ARRAY['version','expiry_height','vin_count','vout_count','sapling_spend_count','sapling_output_count','sprout_joinsplit_count'])
 THEN RAISE EXCEPTION 'Published transaction details required'; END IF;
END$$;
ALTER PUBLICATION ask_public_core_v1 DROP TABLE public.transactions;
ALTER PUBLICATION ask_public_core_v1 ADD TABLE public.transactions(txid,block_height,block_hash,size,fee,value_balance_orchard,is_coinbase,block_time,has_sapling,has_orchard,has_sprout,has_ironwood,value_balance_ironwood,orchard_actions,ironwood_actions);
REVOKE SELECT(version,expiry_height,vin_count,vout_count,sapling_spend_count,sapling_output_count,sprout_joinsplit_count) ON public.transactions FROM ask_core_replicator;
COMMIT;
