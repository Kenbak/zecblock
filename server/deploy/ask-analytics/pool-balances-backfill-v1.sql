\set ON_ERROR_STOP on
-- One bounded batch of the Sapling and Sprout value backfill on the store.
-- Usage: psql -X -d ask_analytics -v lo=0 -v hi=19999 -f pool-balances-backfill-v1.sql
-- Copies the staged mainnet export (analytics_meta.pool_values_backfill, only
-- transactions with a Sapling or Sprout part) into rows that have no value yet,
-- so a replicated value always wins. Rerunning a range changes nothing.
-- Triggers are paused inside the transaction as in
-- transaction-details-backfill-v1.sql, for the same reason.
BEGIN;
SET LOCAL lock_timeout='3s';SET LOCAL statement_timeout='45s';
SET LOCAL enable_hashjoin=off;SET LOCAL enable_mergejoin=off;SET LOCAL enable_seqscan=off;
DO $$BEGIN
 IF current_database()<>'ask_analytics' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR to_regclass('analytics_meta.pool_values_backfill') IS NULL
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('value_balance_sapling','value_balance_sprout') AND NOT attisdropped)<>2
 THEN RAISE EXCEPTION 'Staged pool values and pool-balances-v1.sql required';END IF;
 IF EXISTS(SELECT FROM pg_trigger WHERE tgrelid='public.transactions'::regclass AND NOT tgisinternal AND tgtype::integer&17=17
   AND (tgenabled<>'A' OR tgname NOT IN('ask_track_change','ask_summary_day','ask_address_day')))
 THEN RAISE EXCEPTION 'Unexpected row UPDATE trigger on public.transactions';END IF;
END$$;
CREATE TEMP TABLE pool_values_paused ON COMMIT DROP AS
 SELECT tgname FROM pg_trigger WHERE tgrelid='public.transactions'::regclass AND NOT tgisinternal AND tgtype::integer&17=17;
DO $$DECLARE n name;BEGIN
 FOR n IN SELECT tgname FROM pool_values_paused LOOP EXECUTE format('ALTER TABLE public.transactions DISABLE TRIGGER %I',n);END LOOP;
END$$;
UPDATE public.transactions t SET (value_balance_sapling,value_balance_sprout)=(b.value_balance_sapling,b.value_balance_sprout)
 FROM analytics_meta.pool_values_backfill b
 WHERE t.txid=b.txid AND b.block_height BETWEEN :lo AND :hi AND t.value_balance_sapling IS NULL AND t.value_balance_sprout IS NULL;
DO $$DECLARE n name;BEGIN
 FOR n IN SELECT tgname FROM pool_values_paused LOOP EXECUTE format('ALTER TABLE public.transactions ENABLE ALWAYS TRIGGER %I',n);END LOOP;
 IF EXISTS(SELECT FROM pg_trigger g JOIN pool_values_paused p USING(tgname) WHERE g.tgrelid='public.transactions'::regclass AND g.tgenabled<>'A')
 THEN RAISE EXCEPTION 'Trigger restore failed';END IF;
END$$;
COMMIT;
