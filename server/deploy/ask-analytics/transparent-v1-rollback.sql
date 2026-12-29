\set ON_ERROR_STOP on
-- Reverses transparent-v1.sql only. Order (transparent-data.md): revoke the
-- reader grant, transparent-source-v1-rollback.sql on mainnet, then
-- ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH (copy_data=false);
-- on this store, then this file. It refuses while either table is subscribed.
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN IF current_database()<>'ask_analytics' OR pg_is_in_recovery() OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR to_regclass('public.transaction_outputs') IS NULL OR to_regclass('public.transaction_inputs') IS NULL
 OR EXISTS(SELECT FROM pg_subscription_rel WHERE srrelid IN('public.transaction_outputs'::regclass,'public.transaction_inputs'::regclass))
 THEN RAISE EXCEPTION 'Dedicated store with the transparent tables, removed from the subscription, required';END IF;END$$;
DROP VIEW analytics_public.transparent_outputs_query,analytics_public.transparent_inputs_query,analytics_public.transparent_counts_query;
DELETE FROM analytics_meta.dataset_state WHERE dataset IN('transparent_outputs','transparent_inputs');
DROP TABLE public.transaction_outputs,public.transaction_inputs;
COMMIT;
