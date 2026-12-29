\set ON_ERROR_STOP on
-- Additive dedicated-store migration: every transparent output and input (two
-- large replicated tables, reviewed columns only). Requires
-- transaction-details-v1.sql. Apply BEFORE transparent-source-v1.sql: a published
-- table without its destination table stops apply, and disable_on_error halts all
-- research. No reader grant here: transparent-grant-v1.sql runs only after the
-- worker build that lists the views. Rollback: transparent-data.md.
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN
 IF current_database()<>'ask_analytics' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM analytics_meta.identity WHERE store_kind='logical_public_core' AND schema_version=1)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('vin_count','vout_count') AND NOT attisdropped)<>2
 OR to_regclass('public.transaction_outputs') IS NOT NULL OR to_regclass('public.transaction_inputs') IS NOT NULL
 OR EXISTS(SELECT FROM analytics_meta.dataset_state WHERE dataset IN('transparent_outputs','transparent_inputs'))
 THEN RAISE EXCEPTION 'Dedicated store with transaction details and no transparent tables required';END IF;
END$$;
SET LOCAL ROLE analytics_owner;
-- Same names, types and keys as the reviewed source columns. The source also
-- updates an output when it is spent; spent state stays private because it
-- changes, and transparent_inputs already names every spent output.
CREATE TABLE public.transaction_outputs(txid text,vout_index integer,value bigint,address text,script_type text,PRIMARY KEY(txid,vout_index));
CREATE TABLE public.transaction_inputs(txid text,vout_index integer,prev_txid text,prev_vout integer,address text,value bigint,PRIMARY KEY(txid,vout_index));
INSERT INTO analytics_meta.dataset_state(dataset) VALUES('transparent_outputs'),('transparent_inputs');
RESET ROLE;
GRANT SELECT ON public.transaction_outputs,public.transaction_inputs TO ask_public_view_owner;
SET LOCAL ROLE ask_public_view_owner;
-- Reads go from a transaction to its rows by primary key (OFFSET 0 lateral), so
-- a height or txid filter never scans or hash-joins the large tables under the
-- reader's work_mem. Admission verifies canonical transaction identity.
CREATE VIEW analytics_public.transparent_outputs_query WITH(security_barrier=true) AS
 SELECT t.txid,o.vout_index AS output_index,t.block_height AS height,t.block_time AS timestamp,o.address,o.value,o.script_type,t.is_coinbase AS coinbase
 FROM public.transactions t
 CROSS JOIN LATERAL(SELECT o.vout_index,o.address,o.value,o.script_type FROM public.transaction_outputs o WHERE o.txid=t.txid OFFSET 0) o
 CROSS JOIN analytics_public.dataset_coverage c CROSS JOIN analytics_public.coverage core
 WHERE c.dataset='transparent_outputs' AND c.ready AND core.ready AND t.block_height BETWEEN core.covered_from AND core.covered_through;
CREATE VIEW analytics_public.transparent_inputs_query WITH(security_barrier=true) AS
 SELECT t.txid,i.vout_index AS input_index,t.block_height AS height,t.block_time AS timestamp,i.prev_txid,i.prev_vout AS prev_output_index,i.address,i.value
 FROM public.transactions t
 CROSS JOIN LATERAL(SELECT i.vout_index,i.prev_txid,i.prev_vout,i.address,i.value FROM public.transaction_inputs i WHERE i.txid=t.txid OFFSET 0) i
 CROSS JOIN analytics_public.dataset_coverage c CROSS JOIN analytics_public.coverage core
 WHERE c.dataset='transparent_inputs' AND c.ready AND core.ready AND NOT t.is_coinbase AND t.block_height BETWEEN core.covered_from AND core.covered_through;
-- One row per transaction, coinbase included: the counts parsed from the
-- transaction itself, independent of the rows above. The exporter reconciles
-- every file against them. A coinbase input spends nothing and counts as 0.
CREATE VIEW analytics_public.transparent_counts_query WITH(security_barrier=true) AS
 SELECT t.block_height AS height,t.vout_count AS outputs,CASE WHEN t.is_coinbase THEN 0 ELSE t.vin_count END AS inputs
 FROM public.transactions t CROSS JOIN analytics_public.coverage core
 WHERE core.ready AND t.block_height BETWEEN core.covered_from AND core.covered_through;
RESET ROLE;
REVOKE ALL ON public.transaction_outputs,public.transaction_inputs FROM PUBLIC;
COMMIT;
