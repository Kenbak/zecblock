\set ON_ERROR_STOP on
-- Undo transparent-index-v1.sql. Apply transparent-inputs-view-v1-rollback.sql first.
SET lock_timeout='5s';
DROP INDEX CONCURRENTLY IF EXISTS public.transaction_inputs_prev_idx;
ALTER TABLE public.transaction_outputs ALTER COLUMN txid RESET (n_distinct);
ALTER TABLE public.transaction_inputs ALTER COLUMN txid RESET (n_distinct),ALTER COLUMN prev_txid RESET (n_distinct);
ANALYZE public.transaction_outputs;
ANALYZE public.transaction_inputs;
