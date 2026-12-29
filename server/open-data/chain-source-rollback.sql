\set ON_ERROR_STOP on
-- Removes everything chain-source.sql created. Stop the exporter first.
BEGIN;
SET LOCAL lock_timeout='500ms';
DROP SCHEMA open_data CASCADE;
REVOKE USAGE ON SCHEMA public FROM open_data_view_owner;
REVOKE SELECT(height,hash) ON public.blocks FROM open_data_view_owner;
REVOKE SELECT(txid,block_height,block_hash,block_time,is_coinbase,vin_count,vout_count) ON public.transactions FROM open_data_view_owner;
REVOKE SELECT(txid,vout_index,prev_txid,prev_vout,address,value) ON public.transaction_inputs FROM open_data_view_owner;
REVOKE SELECT(txid,vout_index,address,value,script_type) ON public.transaction_outputs FROM open_data_view_owner;
DROP ROLE open_data_reader;
DROP ROLE open_data_view_owner;
COMMIT;
