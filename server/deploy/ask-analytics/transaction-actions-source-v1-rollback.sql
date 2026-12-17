\set ON_ERROR_STOP on
-- Reverses transaction-actions-source-v1.sql only. Run before the destination
-- rollback, then note pg_current_wal_lsn() for transaction-actions-v1-rollback.sql.
-- public.transactions returns to its original 13 columns in one transaction.
BEGIN;
SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='5s';
DO $$BEGIN
 IF current_database()<>'zcash_explorer_mainnet' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_publication_tables WHERE pubname='ask_public_core_v1' AND schemaname='public' AND tablename='transactions' AND 'orchard_actions'=ANY(attnames) AND 'ironwood_actions'=ANY(attnames))
 THEN RAISE EXCEPTION 'Published transaction actions required'; END IF;
END$$;
ALTER PUBLICATION ask_public_core_v1 DROP TABLE public.transactions;
ALTER PUBLICATION ask_public_core_v1 ADD TABLE public.transactions(txid,block_height,block_hash,size,fee,value_balance_orchard,is_coinbase,block_time,has_sapling,has_orchard,has_sprout,has_ironwood,value_balance_ironwood);
REVOKE SELECT(orchard_actions,ironwood_actions) ON public.transactions FROM ask_core_replicator;
COMMIT;
