\set ON_ERROR_STOP on
-- Reverses transaction-actions-v1.sql only. Order (transaction-actions.md):
-- 1. deploy the API without the action columns;
-- 2. transaction-actions-source-v1-rollback.sql on mainnet, then note
--    pg_current_wal_lsn() there;
-- 3. this file, with that LSN, once the subscription has applied past it:
--      PGOPTIONS='-c zecblock.actions_source_rollback_lsn=<lsn>' psql -d ask_analytics -f ...
--    It refuses until the subscription's applied origin LSN reaches it: dropping
--    the columns while apply still holds changes that carry them stops apply.
-- A view cannot lose columns through CREATE OR REPLACE, so the three views that
-- carry or depend on them are dropped and re-created with their original
-- definitions and the same grants. Any other dependent view makes this fail
-- atomically instead of cascading.
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN
 IF current_database()<>'ask_analytics' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('orchard_actions','ironwood_actions') AND NOT attisdropped)<>2
 THEN RAISE EXCEPTION 'Dedicated store with the transaction action columns required';END IF;
 IF coalesce(current_setting('zecblock.actions_source_rollback_lsn',true),'')!~'^[0-9A-F]{1,8}/[0-9A-F]{1,8}$'
 THEN RAISE EXCEPTION 'Source rollback LSN required (zecblock.actions_source_rollback_lsn)';END IF;
 -- Advances with the next replicated source commit (the feed signal heartbeat).
 IF NOT EXISTS(SELECT FROM pg_subscription s JOIN pg_replication_origin_status o ON o.external_id='pg_'||s.oid
   WHERE s.subname='ask_public_core_v1' AND o.remote_lsn>=current_setting('zecblock.actions_source_rollback_lsn')::pg_lsn)
 THEN RAISE EXCEPTION 'Apply has not passed the source rollback LSN yet';END IF;
 IF EXISTS(SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
   WHERE c.oid IN('analytics_public.transactions'::regclass,'analytics_public.transactions_query'::regclass,'analytics_public.flows'::regclass)
   AND (a.grantee=0 OR a.grantor<>c.relowner OR a.is_grantable))
 THEN RAISE EXCEPTION 'Unexpected grants on the transaction views';END IF;
END$$;
CREATE TEMP TABLE transaction_actions_view_grants ON COMMIT DROP AS
 SELECT c.relname::text AS view,a.privilege_type,r.rolname::text AS grantee
 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid=a.grantee
 WHERE c.oid IN('analytics_public.transactions'::regclass,'analytics_public.transactions_query'::regclass,'analytics_public.flows'::regclass)
 AND a.grantee<>c.relowner;
DROP VIEW analytics_public.transactions_query;
DROP VIEW analytics_public.flows;
DROP VIEW analytics_public.transactions;
SET LOCAL ROLE ask_public_view_owner;
-- Original definitions: subscriber-core-v1.sql and core-query-views-v1.sql.
CREATE VIEW analytics_public.transactions WITH(security_barrier=true) AS
 SELECT t.txid,t.block_height,t.block_hash,t.block_time,t.is_coinbase,t.fee,t.size,
  t.has_sapling,t.has_orchard,t.has_ironwood,t.has_sprout,t.value_balance_orchard,t.value_balance_ironwood
 FROM public.transactions t JOIN analytics_public.blocks b
  ON b.height=t.block_height AND b.hash=t.block_hash AND b.timestamp=t.block_time;
CREATE VIEW analytics_public.flows WITH(security_barrier=true) AS
 SELECT f.txid,f.block_height,f.block_time,f.flow_type,f.pool,f.amount_zat
 FROM public.shielded_flows f JOIN analytics_public.transactions t
  ON t.txid=f.txid AND t.block_height=f.block_height AND t.block_time=f.block_time;
CREATE VIEW analytics_public.transactions_query WITH(security_barrier=true) AS SELECT t.txid,t.block_height AS height,t.block_time AS timestamp,b.miner_address AS miner,(t.has_sapling OR t.has_orchard OR t.has_ironwood OR t.has_sprout) AS shielded,t.has_orchard AS orchard,t.has_ironwood AS ironwood,t.has_sapling AS sapling,t.size AS bytes,t.fee AS fees FROM public.transactions t CROSS JOIN analytics_public.coverage c LEFT JOIN public.blocks b ON b.height=t.block_height WHERE c.ready AND t.block_height BETWEEN c.covered_from AND c.covered_through AND t.is_coinbase=false;
RESET ROLE;
DO $$DECLARE g record;BEGIN
 FOR g IN SELECT * FROM transaction_actions_view_grants LOOP
  EXECUTE format('GRANT %s ON analytics_public.%I TO %I',g.privilege_type,g.view,g.grantee);
 END LOOP;
END$$;
REVOKE SELECT(orchard_actions,ironwood_actions) ON public.transactions FROM ask_public_view_owner;
ALTER TABLE public.transactions DROP COLUMN orchard_actions,DROP COLUMN ironwood_actions;
COMMIT;
