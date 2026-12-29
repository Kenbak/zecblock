\set ON_ERROR_STOP on
-- Restore the transparent-v1.sql definition.
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN IF current_database()<>'ask_analytics' OR pg_is_in_recovery() OR to_regclass('analytics_public.transparent_inputs_query') IS NULL
 THEN RAISE EXCEPTION 'Analytics store with the transparent views required';END IF;END$$;
SET LOCAL ROLE ask_public_view_owner;
CREATE OR REPLACE VIEW analytics_public.transparent_inputs_query WITH(security_barrier=true) AS
 SELECT t.txid,i.vout_index AS input_index,t.block_height AS height,t.block_time AS timestamp,i.prev_txid,i.prev_vout AS prev_output_index,i.address,i.value
 FROM public.transactions t
 CROSS JOIN LATERAL(SELECT i.vout_index,i.prev_txid,i.prev_vout,i.address,i.value FROM public.transaction_inputs i WHERE i.txid=t.txid OFFSET 0) i
 CROSS JOIN analytics_public.dataset_coverage c CROSS JOIN analytics_public.coverage core
 WHERE c.dataset='transparent_inputs' AND c.ready AND core.ready AND NOT t.is_coinbase AND t.block_height BETWEEN core.covered_from AND core.covered_through;
RESET ROLE;
COMMIT;
