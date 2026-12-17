\set ON_ERROR_STOP on
-- Additive dedicated-store migration: post-quantum (Bonsai, NU8) summaries and
-- the daily quantum-exposure snapshot (five small replicated tables, reviewed
-- columns only). Apply BEFORE post-quantum-source-v1.sql: a published table
-- without its destination table stops apply, and disable_on_error halts all
-- research. No reader grant here: post-quantum-grant-v1.sql runs only after the
-- worker build that lists the views. Rollback: see post-quantum.md (source
-- first, then post-quantum-v1-rollback.sql).
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';SET LOCAL timezone='UTC';
DO $$BEGIN
 IF current_database()<>'ask_analytics' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM analytics_meta.identity WHERE store_kind='logical_public_core' AND schema_version=1)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR to_regclass('analytics_public.utxo_daily_query') IS NULL
 OR to_regclass('public.quantum_exposure_daily') IS NOT NULL OR to_regclass('public.post_quantum_flow_blocks') IS NOT NULL
 OR to_regclass('public.post_quantum_flow_amounts') IS NOT NULL OR to_regclass('public.post_quantum_legacy_sources') IS NOT NULL
 OR to_regclass('public.post_quantum_tx_flows') IS NOT NULL
 OR EXISTS(SELECT FROM analytics_meta.dataset_state WHERE dataset IN('quantum_exposure_daily','post_quantum_blocks','post_quantum_sources','post_quantum_transactions'))
 THEN RAISE EXCEPTION 'Existing UTXO catalogue without post-quantum datasets required';END IF;
END$$;
SET LOCAL ROLE analytics_owner;
-- Same names, types and keys as the reviewed source columns. The explorer's
-- hourly snapshot job replaces the current UTC day's exposure row; the flow job
-- rewrites the rows of re-checked heights (reorgs) and, on a classifier change,
-- all rows. captured_at, exchange_zat and idle_5y_zat stay private (the last
-- two repeat values inside breakdown).
CREATE TABLE public.quantum_exposure_daily(day date PRIMARY KEY,height integer,exposed_zat bigint,exposed_addresses bigint,exposed_outputs bigint,breakdown jsonb);
CREATE TABLE public.post_quantum_flow_blocks(height integer,block_hash text,block_time bigint,bonsai_txs integer,bonsai_bytes bigint,bonsai_fees_zat bigint,PRIMARY KEY(height,block_hash));
CREATE TABLE public.post_quantum_flow_amounts(height integer,block_hash text,kind text,pool text,amount_zat bigint,tx_count integer,PRIMARY KEY(height,block_hash,kind,pool));
CREATE TABLE public.post_quantum_legacy_sources(height integer,block_hash text,address text,amount_zat bigint,key_was_exposed boolean,PRIMARY KEY(height,block_hash,address));
CREATE TABLE public.post_quantum_tx_flows(height integer,block_hash text,txid text,tx_index integer,flow text,with_shielded boolean,PRIMARY KEY(height,block_hash,txid));
INSERT INTO analytics_meta.dataset_state(dataset) VALUES('quantum_exposure_daily'),('post_quantum_blocks'),('post_quantum_sources'),('post_quantum_transactions');
RESET ROLE;
GRANT SELECT ON public.quantum_exposure_daily,public.post_quantum_flow_blocks,public.post_quantum_flow_amounts,public.post_quantum_legacy_sources,public.post_quantum_tx_flows TO ask_public_view_owner;
SET LOCAL ROLE ask_public_view_owner;
-- One snapshot per UTC date from 2026-12-16: the exposed transparent balance
-- (reusable addresses whose key is on-chain, plus unspent P2PK and bare-multisig
-- outputs) at height, split by holder label and by idle time. A completed date
-- keeps its last hourly snapshot; the current date's row is replaced hourly.
CREATE VIEW analytics_public.quantum_exposure_daily_query WITH(security_barrier=true) AS
 SELECT q.day AS date,q.height,q.exposed_zat AS exposed,q.exposed_addresses AS addresses,q.exposed_outputs AS outputs,
  e.exchange,e.exchange_addresses,e.mining,e.other_labelled,e.unlabelled,
  i.idle_lt_1y,i.idle_1_3y,i.idle_3_5y,i.idle_5y_plus
 FROM public.quantum_exposure_daily q
 CROSS JOIN LATERAL(SELECT max((x->>'zat')::bigint) FILTER(WHERE x->>'key'='exchange') AS exchange,
   max((x->>'addresses')::bigint) FILTER(WHERE x->>'key'='exchange') AS exchange_addresses,
   max((x->>'zat')::bigint) FILTER(WHERE x->>'key'='mining') AS mining,
   max((x->>'zat')::bigint) FILTER(WHERE x->>'key'='other') AS other_labelled,
   max((x->>'zat')::bigint) FILTER(WHERE x->>'key'='unlabelled') AS unlabelled
  FROM pg_catalog.jsonb_array_elements(q.breakdown->'byEntity') x) e
 CROSS JOIN LATERAL(SELECT max((x->>'zat')::bigint) FILTER(WHERE x->>'key'='lt1y') AS idle_lt_1y,
   max((x->>'zat')::bigint) FILTER(WHERE x->>'key'='1to3y') AS idle_1_3y,
   max((x->>'zat')::bigint) FILTER(WHERE x->>'key'='3to5y') AS idle_3_5y,
   max((x->>'zat')::bigint) FILTER(WHERE x->>'key'='5yPlus') AS idle_5y_plus
  FROM pg_catalog.jsonb_array_elements(q.breakdown->'byIdle') x) i
 CROSS JOIN analytics_public.dataset_coverage c CROSS JOIN analytics_public.coverage core
 WHERE c.dataset='quantum_exposure_daily' AND c.ready AND core.ready AND q.height BETWEEN core.covered_from AND core.covered_through;
-- One row per canonical block the flow job has summarised (from 3,684,900, just
-- before NU8; the latest blocks appear once summarised). Rows of a reorged block
-- drop out through the (height, hash) lookup. Each block's lookups go by primary
-- key through OFFSET 0 lateral subqueries, so the plan never hash-joins whole
-- tables under the reader's work_mem (value-pools-v3.sql).
CREATE VIEW analytics_public.post_quantum_blocks_query WITH(security_barrier=true) AS
 SELECT s.height,s.block_time AS timestamp,s.bonsai_txs::bigint AS bonsai_transactions,s.bonsai_bytes,s.bonsai_fees_zat AS bonsai_fees,
  a.from_shielded,a.from_legacy,l.from_exposed,a.from_mining,a.to_shielded,a.to_legacy,a.to_fee
 FROM public.post_quantum_flow_blocks s
 CROSS JOIN LATERAL(SELECT 1 FROM public.blocks b WHERE b.height=s.height AND b.hash=s.block_hash OFFSET 0) b
 CROSS JOIN LATERAL(SELECT coalesce(sum(a.amount_zat) FILTER(WHERE a.kind='fromShielded'),0)::bigint AS from_shielded,
   coalesce(sum(a.amount_zat) FILTER(WHERE a.kind='fromLegacy'),0)::bigint AS from_legacy,
   coalesce(sum(a.amount_zat) FILTER(WHERE a.kind='fromMining'),0)::bigint AS from_mining,
   coalesce(sum(a.amount_zat) FILTER(WHERE a.kind='toShielded'),0)::bigint AS to_shielded,
   coalesce(sum(a.amount_zat) FILTER(WHERE a.kind='toLegacy'),0)::bigint AS to_legacy,
   coalesce(sum(a.amount_zat) FILTER(WHERE a.kind='toFee'),0)::bigint AS to_fee
  FROM public.post_quantum_flow_amounts a WHERE a.height=s.height AND a.block_hash=s.block_hash OFFSET 0) a
 CROSS JOIN LATERAL(SELECT CASE WHEN count(*) FILTER(WHERE l.amount_zat IS NULL)>0 THEN NULL
   ELSE coalesce(sum(l.amount_zat) FILTER(WHERE l.key_was_exposed),0)::bigint END AS from_exposed
  FROM public.post_quantum_legacy_sources l WHERE l.height=s.height AND l.block_hash=s.block_hash OFFSET 0) l
 CROSS JOIN analytics_public.dataset_coverage c CROSS JOIN analytics_public.coverage core
 WHERE c.dataset='post_quantum_blocks' AND c.ready AND core.ready AND s.height BETWEEN core.covered_from AND core.covered_through;
-- One row per legacy transparent address and canonical block whose value moved
-- into Bonsai coins (shares of each transaction's fromLegacy amount, in
-- proportion to what each address spent). key_was_exposed: the address had
-- spent, or its key had appeared in an output script, in an earlier block.
CREATE VIEW analytics_public.post_quantum_sources_query WITH(security_barrier=true) AS
 SELECT l.height,b.timestamp,l.address,l.amount_zat AS amount,l.key_was_exposed
 FROM public.post_quantum_legacy_sources l
 CROSS JOIN LATERAL(SELECT b.timestamp FROM public.blocks b WHERE b.height=l.height AND b.hash=l.block_hash OFFSET 0) b
 CROSS JOIN analytics_public.dataset_coverage c CROSS JOIN analytics_public.coverage core
 WHERE c.dataset='post_quantum_sources' AND c.ready AND core.ready AND l.height BETWEEN core.covered_from AND core.covered_through;
-- One row per transaction in a summarised canonical block that creates or
-- spends a Bonsai coin: flow is into, out or within; with_shielded is true when
-- it also moves value into or out of a shielded pool.
CREATE VIEW analytics_public.post_quantum_transactions_query WITH(security_barrier=true) AS
 SELECT f.txid,f.height,b.timestamp,f.tx_index,f.flow,f.with_shielded
 FROM public.post_quantum_tx_flows f
 CROSS JOIN LATERAL(SELECT b.timestamp FROM public.blocks b WHERE b.height=f.height AND b.hash=f.block_hash OFFSET 0) b
 CROSS JOIN analytics_public.dataset_coverage c CROSS JOIN analytics_public.coverage core
 WHERE c.dataset='post_quantum_transactions' AND c.ready AND core.ready AND f.height BETWEEN core.covered_from AND core.covered_through;
RESET ROLE;
REVOKE ALL ON public.quantum_exposure_daily,public.post_quantum_flow_blocks,public.post_quantum_flow_amounts,public.post_quantum_legacy_sources,public.post_quantum_tx_flows FROM PUBLIC;
COMMIT;
