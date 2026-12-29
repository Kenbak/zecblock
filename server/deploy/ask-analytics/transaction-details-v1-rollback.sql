\set ON_ERROR_STOP on
-- Reverses transaction-details-v1.sql only, after transparent-v1-rollback.sql and
-- transaction-details-source-v1-rollback.sql. Pass the source LSN noted there:
--   PGOPTIONS='-c zecblock.details_source_rollback_lsn=<lsn>' psql -d ask_analytics -f ...
-- It refuses until apply has passed that LSN: dropping the columns while apply
-- still holds changes that carry them stops apply.
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN
 IF current_database()<>'ask_analytics' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('version','expiry_height','vin_count','vout_count','sapling_spend_count','sapling_output_count','sprout_joinsplit_count') AND NOT attisdropped)<>7
 OR to_regclass('analytics_public.transparent_counts_query') IS NOT NULL
 THEN RAISE EXCEPTION 'Dedicated store with transaction details and no transparent views required';END IF;
 IF coalesce(current_setting('zecblock.details_source_rollback_lsn',true),'')!~'^[0-9A-F]{1,8}/[0-9A-F]{1,8}$'
 THEN RAISE EXCEPTION 'Source rollback LSN required (zecblock.details_source_rollback_lsn)';END IF;
 IF NOT EXISTS(SELECT FROM pg_subscription s JOIN pg_replication_origin_status o ON o.external_id='pg_'||s.oid
   WHERE s.subname='ask_public_core_v1' AND o.remote_lsn>=current_setting('zecblock.details_source_rollback_lsn')::pg_lsn)
 THEN RAISE EXCEPTION 'Apply has not passed the source rollback LSN yet';END IF;
 IF EXISTS(SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
   WHERE c.oid='analytics_public.transactions_query'::regclass AND (a.grantee=0 OR a.grantor<>c.relowner OR a.is_grantable))
 THEN RAISE EXCEPTION 'Unexpected grants on transactions_query';END IF;
END$$;
-- A view cannot lose columns through CREATE OR REPLACE: re-create it with the
-- transaction-actions-v1.sql definition and the same grants.
CREATE TEMP TABLE transaction_details_view_grants ON COMMIT DROP AS
 SELECT a.privilege_type,r.rolname::text AS grantee
 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid=a.grantee
 WHERE c.oid='analytics_public.transactions_query'::regclass AND a.grantee<>c.relowner;
DROP VIEW analytics_public.transactions_query;
SET LOCAL ROLE ask_public_view_owner;
CREATE VIEW analytics_public.transactions_query WITH(security_barrier=true) AS SELECT t.txid,t.block_height AS height,t.block_time AS timestamp,b.miner_address AS miner,(t.has_sapling OR t.has_orchard OR t.has_ironwood OR t.has_sprout) AS shielded,t.has_orchard AS orchard,t.has_ironwood AS ironwood,t.has_sapling AS sapling,t.size AS bytes,t.fee AS fees,CASE WHEN t.has_orchard IS FALSE THEN 0 ELSE t.orchard_actions END AS orchard_actions,CASE WHEN t.has_ironwood IS FALSE THEN 0 ELSE t.ironwood_actions END AS ironwood_actions FROM public.transactions t CROSS JOIN analytics_public.coverage c LEFT JOIN public.blocks b ON b.height=t.block_height WHERE c.ready AND t.block_height BETWEEN c.covered_from AND c.covered_through AND t.is_coinbase=false;
RESET ROLE;
DO $$DECLARE g record;BEGIN
 FOR g IN SELECT * FROM transaction_details_view_grants LOOP
  EXECUTE format('GRANT %s ON analytics_public.transactions_query TO %I',g.privilege_type,g.grantee);
 END LOOP;
END$$;
REVOKE SELECT(version,expiry_height,vin_count,vout_count,sapling_spend_count,sapling_output_count,sprout_joinsplit_count) ON public.transactions FROM ask_public_view_owner;
ALTER TABLE public.transactions DROP COLUMN version,DROP COLUMN expiry_height,DROP COLUMN vin_count,DROP COLUMN vout_count,DROP COLUMN sapling_spend_count,DROP COLUMN sapling_output_count,DROP COLUMN sprout_joinsplit_count;
COMMIT;
