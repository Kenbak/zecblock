\set ON_ERROR_STOP on
-- Mainnet publisher: adds the post-quantum flow summaries and the daily
-- quantum-exposure snapshot to the reviewed feed, reviewed columns only. Real
-- production metadata change; owner approval only. Apply post-quantum-v1.sql on
-- the analytics store FIRST. captured_at, exchange_zat and idle_5y_zat of
-- quantum_exposure_daily and the job state table stay private. No source rows,
-- writers, jobs or API change. Rollback: post-quantum-source-v1-rollback.sql.
BEGIN;
SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='5s';
DO $$BEGIN
 IF current_database()<>'zcash_explorer_mainnet' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_publication WHERE pubname='ask_public_core_v1' AND NOT puballtables)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ask_core_replicator' AND rolreplication AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole)
 OR to_regclass('public.quantum_exposure_daily') IS NULL OR to_regclass('public.post_quantum_flow_blocks') IS NULL OR to_regclass('public.post_quantum_flow_amounts') IS NULL
 OR to_regclass('public.post_quantum_legacy_sources') IS NULL OR to_regclass('public.post_quantum_tx_flows') IS NULL
 OR EXISTS(SELECT FROM pg_publication_tables WHERE pubname='ask_public_core_v1' AND schemaname='public' AND tablename IN('quantum_exposure_daily','post_quantum_flow_blocks','post_quantum_flow_amounts','post_quantum_legacy_sources','post_quantum_tx_flows'))
 THEN RAISE EXCEPTION 'Existing reviewed mainnet source feed with the post-quantum tables required'; END IF;
END$$;
GRANT SELECT(day,height,exposed_zat,exposed_addresses,exposed_outputs,breakdown) ON public.quantum_exposure_daily TO ask_core_replicator;
GRANT SELECT(height,block_hash,block_time,bonsai_txs,bonsai_bytes,bonsai_fees_zat) ON public.post_quantum_flow_blocks TO ask_core_replicator;
GRANT SELECT(height,block_hash,kind,pool,amount_zat,tx_count) ON public.post_quantum_flow_amounts TO ask_core_replicator;
GRANT SELECT(height,block_hash,address,amount_zat,key_was_exposed) ON public.post_quantum_legacy_sources TO ask_core_replicator;
GRANT SELECT(height,block_hash,txid,tx_index,flow,with_shielded) ON public.post_quantum_tx_flows TO ask_core_replicator;
ALTER PUBLICATION ask_public_core_v1 ADD TABLE public.quantum_exposure_daily(day,height,exposed_zat,exposed_addresses,exposed_outputs,breakdown),public.post_quantum_flow_blocks(height,block_hash,block_time,bonsai_txs,bonsai_bytes,bonsai_fees_zat),public.post_quantum_flow_amounts(height,block_hash,kind,pool,amount_zat,tx_count),public.post_quantum_legacy_sources(height,block_hash,address,amount_zat,key_was_exposed),public.post_quantum_tx_flows(height,block_hash,txid,tx_index,flow,with_shielded);
COMMIT;
