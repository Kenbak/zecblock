\set ON_ERROR_STOP on
-- Additive dedicated-store migration for the pool_balances and address_balances
-- exports (pool-balances.md). Requires transparent-v1.sql and the value-pool
-- observations. Apply BEFORE pool-balances-source-v1.sql: a published column
-- without its destination column stops apply, and disable_on_error halts all
-- research. No reader grant here: pool-balances-grant-v1.sql runs only after the
-- worker build that lists the views. Rollback: pool-balances.md.
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN
 IF current_database()<>'ask_analytics' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM analytics_meta.identity WHERE store_kind='logical_public_core' AND schema_version=1)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR to_regclass('analytics_public.transparent_counts_query') IS NULL OR to_regclass('analytics_public.issuance_query') IS NULL
 OR to_regclass('public.node_accounting_observations') IS NULL
 OR to_regclass('analytics_public.block_pool_changes_query') IS NOT NULL
 OR EXISTS(SELECT FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('value_balance_sapling','value_balance_sprout') AND NOT attisdropped)
 THEN RAISE EXCEPTION 'Dedicated store with transparent tables, value pools and no pool changes required';END IF;
END$$;
SET LOCAL ROLE analytics_owner;
-- Same names and type as the reviewed source columns. Metadata-only: no rewrite.
ALTER TABLE public.transactions ADD COLUMN value_balance_sapling bigint,ADD COLUMN value_balance_sprout bigint;
RESET ROLE;
GRANT SELECT(value_balance_sapling,value_balance_sprout) ON public.transactions TO ask_public_view_owner;
SET LOCAL ROLE ask_public_view_owner;
-- What each canonical block added to every pool, in zatoshis. A value balance is
-- positive when value leaves its pool, so each change is its negative. A pool is
-- NULL when a transaction that touches it has no recorded value, and transparent
-- is NULL when a block's input or output rows do not match its own counts.
-- transparent_unaddressed is the part held by scripts that have no address.
-- node_* are the serving node's own balances after the block, where recorded.
CREATE VIEW analytics_public.block_pool_changes_query WITH(security_barrier=true) AS
 SELECT b.height,b.hash,b.timestamp,x.transparent,x.transparent_unaddressed,x.sprout,x.sapling,x.orchard,x.ironwood,
  s.lockbox-s.lockbox_disbursed AS lockbox,
  (n.pool_balances_zat->>'transparent')::bigint AS node_transparent,(n.pool_balances_zat->>'sprout')::bigint AS node_sprout,
  (n.pool_balances_zat->>'sapling')::bigint AS node_sapling,(n.pool_balances_zat->>'orchard')::bigint AS node_orchard,
  (n.pool_balances_zat->>'ironwood')::bigint AS node_ironwood,(n.pool_balances_zat->>'lockbox')::bigint AS node_lockbox,
  (n.pool_balances_zat->>'fdldf')::bigint AS node_fdldf
 FROM public.blocks b
 CROSS JOIN LATERAL(SELECT
   CASE WHEN bool_and(o.n=t.vout_count AND (t.is_coinbase OR i.n=t.vin_count)) THEN sum(o.v-i.v)::bigint END AS transparent,
   CASE WHEN bool_and(o.n=t.vout_count AND (t.is_coinbase OR i.n=t.vin_count)) THEN sum(o.u-i.u)::bigint END AS transparent_unaddressed,
   CASE WHEN NOT bool_or(t.has_sprout IS NULL OR t.has_sprout AND t.value_balance_sprout IS NULL) THEN -coalesce(sum(t.value_balance_sprout) FILTER(WHERE t.has_sprout),0)::bigint END AS sprout,
   CASE WHEN NOT bool_or(t.has_sapling IS NULL OR t.has_sapling AND t.value_balance_sapling IS NULL) THEN -coalesce(sum(t.value_balance_sapling) FILTER(WHERE t.has_sapling),0)::bigint END AS sapling,
   CASE WHEN NOT bool_or(t.has_orchard IS NULL OR t.has_orchard AND t.value_balance_orchard IS NULL) THEN -coalesce(sum(t.value_balance_orchard) FILTER(WHERE t.has_orchard),0)::bigint END AS orchard,
   CASE WHEN NOT bool_or(t.has_ironwood IS NULL OR t.has_ironwood AND t.value_balance_ironwood IS NULL) THEN -coalesce(sum(t.value_balance_ironwood) FILTER(WHERE t.has_ironwood),0)::bigint END AS ironwood
  FROM public.transactions t
  CROSS JOIN LATERAL(SELECT count(*) AS n,coalesce(sum(o.value),0) AS v,coalesce(sum(o.value) FILTER(WHERE o.address IS NULL),0) AS u FROM public.transaction_outputs o WHERE o.txid=t.txid) o
  CROSS JOIN LATERAL(SELECT count(*) AS n,coalesce(sum(i.value),0) AS v,coalesce(sum(i.value) FILTER(WHERE i.address IS NULL),0) AS u FROM public.transaction_inputs i WHERE i.txid=t.txid) i
  WHERE t.block_height=b.height) x
 JOIN analytics_public.issuance_query s ON s.height=b.height
 LEFT JOIN public.node_accounting_observations n ON n.height=b.height AND n.hash=b.hash AND n.chain='main'
 CROSS JOIN analytics_public.coverage c
 WHERE c.ready AND b.height BETWEEN c.covered_from AND c.covered_through;
-- Every signed change to an address, up to the last replicated block and not only
-- the admitted one, because public.addresses is current to that block too. The
-- exporter subtracts what came after its snapshot height.
CREATE VIEW analytics_public.address_changes_query WITH(security_barrier=true) AS
 SELECT t.block_height AS height,v.address,v.value
 FROM public.transactions t
 CROSS JOIN LATERAL(SELECT o.address,o.value FROM public.transaction_outputs o WHERE o.txid=t.txid AND o.address IS NOT NULL
  UNION ALL SELECT i.address,-i.value FROM public.transaction_inputs i WHERE i.txid=t.txid AND i.address IS NOT NULL OFFSET 0) v
 CROSS JOIN analytics_public.coverage c WHERE c.ready AND t.block_height>=c.covered_from;
-- The same for post-quantum (tu1) addresses, which public.addresses leaves out.
CREATE VIEW analytics_public.post_quantum_address_changes_query WITH(security_barrier=true) AS
 SELECT t.block_height AS height,t.block_time AS timestamp,v.address,v.value
 FROM (SELECT o.txid,o.address,o.value FROM public.transaction_outputs o WHERE o.address LIKE 'tu1%'
  UNION ALL SELECT i.txid,i.address,-i.value FROM public.transaction_inputs i WHERE i.address LIKE 'tu1%') v
 JOIN public.transactions t ON t.txid=v.txid
 CROSS JOIN analytics_public.coverage c WHERE c.ready AND t.block_height>=c.covered_from;
RESET ROLE;
COMMIT;
