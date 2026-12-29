\set ON_ERROR_STOP on
-- Reverses transparent-source-v1.sql only. Run before the destination rollback.
BEGIN;
SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='5s';
DO $$BEGIN
 IF current_database()<>'zcash_explorer_mainnet' OR pg_is_in_recovery()
 OR (SELECT count(*) FROM pg_publication_tables WHERE pubname='ask_public_core_v1' AND schemaname='public' AND tablename IN('transaction_outputs','transaction_inputs'))<>2
 THEN RAISE EXCEPTION 'Published transparent tables required'; END IF;
END$$;
ALTER PUBLICATION ask_public_core_v1 DROP TABLE public.transaction_outputs,public.transaction_inputs;
REVOKE SELECT(txid,vout_index,value,address,script_type) ON public.transaction_outputs FROM ask_core_replicator;
REVOKE SELECT(txid,vout_index,prev_txid,prev_vout,address,value) ON public.transaction_inputs FROM ask_core_replicator;
COMMIT;
