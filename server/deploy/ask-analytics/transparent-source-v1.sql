\set ON_ERROR_STOP on
-- Mainnet publisher: adds every transparent output and input to the reviewed
-- feed, reviewed columns only. Real production metadata change; owner approval
-- only. Apply transparent-v1.sql on the analytics store FIRST. Scripts, sequence
-- numbers and spent state stay private. No source rows, writers, jobs or API
-- change. The copy starts with REFRESH PUBLICATION on the store, not here.
-- Rollback: transparent-source-v1-rollback.sql.
BEGIN;
SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='5s';
DO $$BEGIN
 IF current_database()<>'zcash_explorer_mainnet' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_publication WHERE pubname='ask_public_core_v1' AND NOT puballtables)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ask_core_replicator' AND rolreplication AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole)
 OR to_regclass('public.transaction_outputs') IS NULL OR to_regclass('public.transaction_inputs') IS NULL
 OR NOT EXISTS(SELECT FROM pg_publication_tables WHERE pubname='ask_public_core_v1' AND schemaname='public' AND tablename='transactions' AND 'vout_count'=ANY(attnames))
 OR EXISTS(SELECT FROM pg_publication_tables WHERE pubname='ask_public_core_v1' AND schemaname='public' AND tablename IN('transaction_outputs','transaction_inputs'))
 THEN RAISE EXCEPTION 'Existing reviewed mainnet source feed with transaction details required'; END IF;
END$$;
GRANT SELECT(txid,vout_index,value,address,script_type) ON public.transaction_outputs TO ask_core_replicator;
GRANT SELECT(txid,vout_index,prev_txid,prev_vout,address,value) ON public.transaction_inputs TO ask_core_replicator;
ALTER PUBLICATION ask_public_core_v1 ADD TABLE public.transaction_outputs(txid,vout_index,value,address,script_type),public.transaction_inputs(txid,vout_index,prev_txid,prev_vout,address,value);
COMMIT;
