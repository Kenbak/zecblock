\set ON_ERROR_STOP on
-- Reader grant for the exporter views, applied only AFTER the worker build that
-- lists them in coreViews is running (pool-balances.md). The worker's guard
-- refuses every query while the reader can select a view it does not list.
-- Rollback: the matching REVOKE ALL ... FROM ask_public_reader.
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN IF current_database()<>'ask_analytics' OR pg_is_in_recovery() OR to_regclass('analytics_public.block_pool_changes_query') IS NULL
 THEN RAISE EXCEPTION 'pool-balances-v1.sql required on the analytics store';END IF;END$$;
GRANT SELECT ON analytics_public.block_pool_changes_query,analytics_public.address_changes_query,analytics_public.post_quantum_address_changes_query TO ask_public_reader;
COMMIT;
