\set ON_ERROR_STOP on
-- Same rows, columns, owner and grants as transparent-v1.sql. A plain join lets a
-- prev_txid filter start from transaction_inputs_prev_idx instead of reading
-- every transaction. Needs the index and the statistics of
-- transparent-index-v1.sql, which keep height and txid filters on primary keys.
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN IF current_database()<>'ask_analytics' OR pg_is_in_recovery() OR to_regclass('analytics_public.transparent_inputs_query') IS NULL OR NOT coalesce((SELECT indisvalid FROM pg_index WHERE indexrelid=to_regclass('public.transaction_inputs_prev_idx')),false)
 THEN RAISE EXCEPTION 'transparent-index-v1.sql required';END IF;END$$;
SET LOCAL ROLE ask_public_view_owner;
CREATE OR REPLACE VIEW analytics_public.transparent_inputs_query WITH(security_barrier=true) AS
 SELECT t.txid,i.vout_index AS input_index,t.block_height AS height,t.block_time AS timestamp,i.prev_txid,i.prev_vout AS prev_output_index,i.address,i.value
 FROM public.transactions t JOIN public.transaction_inputs i ON i.txid=t.txid
 CROSS JOIN analytics_public.dataset_coverage c CROSS JOIN analytics_public.coverage core
 WHERE c.dataset='transparent_inputs' AND c.ready AND core.ready AND NOT t.is_coinbase AND t.block_height BETWEEN core.covered_from AND core.covered_through;
RESET ROLE;
COMMIT;
