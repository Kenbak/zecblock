\set ON_ERROR_STOP on
-- Reader grant for the transparent views, applied only AFTER the worker build
-- that lists them in coreViews is running (transparent-data.md). The worker's
-- guard refuses every query while the reader can select a view it does not list.
-- Rollback: REVOKE ALL ON analytics_public.transparent_outputs_query,analytics_public.transparent_inputs_query,analytics_public.transparent_counts_query FROM ask_public_reader;
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN IF current_database()<>'ask_analytics' OR pg_is_in_recovery() OR to_regclass('analytics_public.transparent_counts_query') IS NULL
 THEN RAISE EXCEPTION 'transparent-v1.sql required on the analytics store';END IF;END$$;
GRANT SELECT ON analytics_public.transparent_outputs_query,analytics_public.transparent_inputs_query,analytics_public.transparent_counts_query TO ask_public_reader;
COMMIT;
