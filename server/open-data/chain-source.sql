\set ON_ERROR_STOP on
-- Read-only source for the transparent tables of the open dataset. Apply once on
-- the explorer's mainnet PRIMARY; the views and roles reach the standby through
-- replication, and the exporter reads the standby.
--
-- open_data_reader sees only these views. It has no password here: set one with
-- \password and store it on the analytics host, never in the repository.
-- Rollback: chain-source-rollback.sql.
BEGIN;
SET LOCAL lock_timeout='500ms';
SET LOCAL statement_timeout='30s';
DO $$BEGIN
 IF pg_is_in_recovery() OR to_regclass('public.transaction_inputs') IS NULL
 OR to_regclass('public.transaction_outputs') IS NULL OR to_regnamespace('open_data') IS NOT NULL
 THEN RAISE EXCEPTION 'Explorer primary without an open_data schema required';END IF;
END$$;
CREATE ROLE open_data_view_owner NOLOGIN;
CREATE ROLE open_data_reader LOGIN CONNECTION LIMIT 2;
ALTER ROLE open_data_reader SET default_transaction_read_only=on;
ALTER ROLE open_data_reader SET statement_timeout='120s';
GRANT SELECT(height,hash) ON public.blocks TO open_data_view_owner;
GRANT SELECT(txid,block_height,block_hash,block_time,is_coinbase,vin_count,vout_count) ON public.transactions TO open_data_view_owner;
GRANT SELECT(txid,vout_index,prev_txid,prev_vout,address,value) ON public.transaction_inputs TO open_data_view_owner;
GRANT SELECT(txid,vout_index,address,value,script_type) ON public.transaction_outputs TO open_data_view_owner;
GRANT USAGE ON SCHEMA public TO open_data_view_owner;
CREATE SCHEMA open_data;
CREATE VIEW open_data.blocks AS SELECT height::bigint AS height,hash FROM public.blocks;
-- Every row is tied to the canonical block at its height by hash.
CREATE VIEW open_data.transparent_outputs AS
 SELECT o.txid,o.vout_index AS output_index,t.block_height AS height,t.block_time AS timestamp,o.address,o.value,
  o.script_type,t.is_coinbase AS coinbase
 FROM public.transactions t JOIN public.blocks b ON b.height=t.block_height AND b.hash=t.block_hash
 JOIN public.transaction_outputs o ON o.txid=t.txid;
CREATE VIEW open_data.transparent_inputs AS
 SELECT i.txid,i.vout_index AS input_index,t.block_height AS height,t.block_time AS timestamp,i.prev_txid,
  i.prev_vout AS prev_output_index,i.address,i.value
 FROM public.transactions t JOIN public.blocks b ON b.height=t.block_height AND b.hash=t.block_hash
 JOIN public.transaction_inputs i ON i.txid=t.txid
 WHERE NOT t.is_coinbase;
-- Counts parsed from each transaction, independent of the input and output rows.
CREATE VIEW open_data.transaction_counts AS
 SELECT t.block_height AS height,t.vout_count AS outputs,CASE WHEN t.is_coinbase THEN 0 ELSE t.vin_count END AS inputs
 FROM public.transactions t JOIN public.blocks b ON b.height=t.block_height AND b.hash=t.block_hash;
ALTER VIEW open_data.blocks OWNER TO open_data_view_owner;
ALTER VIEW open_data.transparent_outputs OWNER TO open_data_view_owner;
ALTER VIEW open_data.transparent_inputs OWNER TO open_data_view_owner;
ALTER VIEW open_data.transaction_counts OWNER TO open_data_view_owner;
REVOKE ALL ON SCHEMA open_data FROM PUBLIC;
GRANT USAGE ON SCHEMA open_data TO open_data_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA open_data TO open_data_reader;
COMMIT;
