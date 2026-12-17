\set ON_ERROR_STOP on
-- Reverses post-quantum-source-v1.sql only. Run before the destination rollback.
BEGIN;
SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='5s';
DO $$BEGIN
 IF current_database()<>'zcash_explorer_mainnet' OR pg_is_in_recovery()
 OR (SELECT count(*) FROM pg_publication_tables WHERE pubname='ask_public_core_v1' AND schemaname='public' AND tablename IN('quantum_exposure_daily','post_quantum_flow_blocks','post_quantum_flow_amounts','post_quantum_legacy_sources','post_quantum_tx_flows'))<>5
 THEN RAISE EXCEPTION 'Published post-quantum tables required'; END IF;
END$$;
ALTER PUBLICATION ask_public_core_v1 DROP TABLE public.quantum_exposure_daily,public.post_quantum_flow_blocks,public.post_quantum_flow_amounts,public.post_quantum_legacy_sources,public.post_quantum_tx_flows;
REVOKE SELECT(day,height,exposed_zat,exposed_addresses,exposed_outputs,breakdown) ON public.quantum_exposure_daily FROM ask_core_replicator;
REVOKE SELECT(height,block_hash,block_time,bonsai_txs,bonsai_bytes,bonsai_fees_zat) ON public.post_quantum_flow_blocks FROM ask_core_replicator;
REVOKE SELECT(height,block_hash,kind,pool,amount_zat,tx_count) ON public.post_quantum_flow_amounts FROM ask_core_replicator;
REVOKE SELECT(height,block_hash,address,amount_zat,key_was_exposed) ON public.post_quantum_legacy_sources FROM ask_core_replicator;
REVOKE SELECT(height,block_hash,txid,tx_index,flow,with_shielded) ON public.post_quantum_tx_flows FROM ask_core_replicator;
COMMIT;
