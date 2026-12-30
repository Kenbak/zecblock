\set ON_ERROR_STOP on
-- Reverses pool-balances-v1.sql only, after pool-balances-source-v1-rollback.sql.
-- Pass the source LSN noted there:
--   PGOPTIONS='-c zecblock.pools_source_rollback_lsn=<lsn>' psql -d ask_analytics -f ...
-- It refuses until apply has passed that LSN: dropping the columns while apply
-- still holds changes that carry them stops apply.
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='30s';
DO $$BEGIN
 IF current_database()<>'ask_analytics' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR to_regclass('analytics_public.block_pool_changes_query') IS NULL
 THEN RAISE EXCEPTION 'Dedicated store with pool changes required';END IF;
 IF coalesce(current_setting('zecblock.pools_source_rollback_lsn',true),'')!~'^[0-9A-F]{1,8}/[0-9A-F]{1,8}$'
 THEN RAISE EXCEPTION 'Source rollback LSN required (zecblock.pools_source_rollback_lsn)';END IF;
 IF NOT EXISTS(SELECT FROM pg_subscription s JOIN pg_replication_origin_status o ON o.external_id='pg_'||s.oid
   WHERE s.subname='ask_public_core_v1' AND o.remote_lsn>=current_setting('zecblock.pools_source_rollback_lsn')::pg_lsn)
 THEN RAISE EXCEPTION 'Apply has not passed the source rollback LSN yet';END IF;
END$$;
DROP VIEW analytics_public.block_pool_changes_query,analytics_public.address_changes_query,analytics_public.post_quantum_address_changes_query;
DROP INDEX IF EXISTS public.transaction_outputs_post_quantum_idx,public.transaction_inputs_post_quantum_idx;
REVOKE SELECT(value_balance_sapling,value_balance_sprout) ON public.transactions FROM ask_public_view_owner;
ALTER TABLE public.transactions DROP COLUMN value_balance_sapling,DROP COLUMN value_balance_sprout;
COMMIT;
