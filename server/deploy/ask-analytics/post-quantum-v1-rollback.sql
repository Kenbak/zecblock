\set ON_ERROR_STOP on
-- Reverses post-quantum-v1.sql only. Order (post-quantum.md):
-- 1. revoke the reader grant and deploy code with the post-quantum datasets unpublished;
-- 2. post-quantum-source-v1-rollback.sql on mainnet;
-- 3. ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH (copy_data=false);
--    on this store, so the subscription no longer lists any of the five tables;
-- 4. this file. It refuses while the subscription still lists any of them.
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN IF current_database()<>'ask_analytics' OR pg_is_in_recovery() OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR to_regclass('public.quantum_exposure_daily') IS NULL OR to_regclass('public.post_quantum_flow_blocks') IS NULL OR to_regclass('public.post_quantum_flow_amounts') IS NULL
 OR to_regclass('public.post_quantum_legacy_sources') IS NULL OR to_regclass('public.post_quantum_tx_flows') IS NULL
 OR EXISTS(SELECT FROM pg_subscription_rel WHERE srrelid IN('public.quantum_exposure_daily'::regclass,'public.post_quantum_flow_blocks'::regclass,'public.post_quantum_flow_amounts'::regclass,'public.post_quantum_legacy_sources'::regclass,'public.post_quantum_tx_flows'::regclass))
 THEN RAISE EXCEPTION 'Dedicated store with the post-quantum datasets, removed from the subscription, required';END IF;END$$;
DROP VIEW analytics_public.quantum_exposure_daily_query,analytics_public.post_quantum_blocks_query,analytics_public.post_quantum_sources_query,analytics_public.post_quantum_transactions_query;
DELETE FROM analytics_meta.dataset_state WHERE dataset IN('quantum_exposure_daily','post_quantum_blocks','post_quantum_sources','post_quantum_transactions');
DROP TABLE public.quantum_exposure_daily,public.post_quantum_flow_blocks,public.post_quantum_flow_amounts,public.post_quantum_legacy_sources,public.post_quantum_tx_flows;
COMMIT;
