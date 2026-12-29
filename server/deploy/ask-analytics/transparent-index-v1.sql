\set ON_ERROR_STOP on
-- Additive dedicated-store migration for research queries on transparent data
-- (transparent-data.md). CREATE INDEX CONCURRENTLY cannot run in a transaction:
-- replication keeps applying while it builds. If it fails, drop the INVALID index
-- with transparent-index-v1-rollback.sql and run this file again.
SET lock_timeout='5s';SET statement_timeout='2h';SET maintenance_work_mem='2GB';
-- The store caps temporary files at 256 MB for every session; this sort needs
-- about 20 GB. Session only, superuser only.
SET temp_file_limit='64GB';
DO $$BEGIN IF current_database()<>'ask_analytics' OR pg_is_in_recovery() OR to_regclass('public.transaction_inputs') IS NULL
 OR EXISTS(SELECT FROM pg_subscription_rel WHERE srrelid IN('public.transaction_inputs'::regclass,'public.transaction_outputs'::regclass) AND srsubstate<>'r')
 THEN RAISE EXCEPTION 'Copied transparent tables on the analytics store required';END IF;END$$;
SET ROLE analytics_owner;
-- Which input spent an output: transparent_inputs filtered by prev_txid.
CREATE INDEX CONCURRENTLY transaction_inputs_prev_idx ON public.transaction_inputs(prev_txid,prev_vout);
-- ANALYZE samples whole pages, and rows of one transaction sit together, so it
-- finds about 100 times too few distinct transactions. That inflates the cost
-- of every lookup by txid beyond the research budget. Fractions of the row
-- count, from the counts of the whole chain: 16.6M transactions hold 192M
-- outputs and 12.4M hold 165M inputs.
ALTER TABLE public.transaction_outputs ALTER COLUMN txid SET (n_distinct=-0.087);
ALTER TABLE public.transaction_inputs ALTER COLUMN txid SET (n_distinct=-0.076),ALTER COLUMN prev_txid SET (n_distinct=-0.076);
ANALYZE public.transaction_outputs;
ANALYZE public.transaction_inputs;
RESET ROLE;
