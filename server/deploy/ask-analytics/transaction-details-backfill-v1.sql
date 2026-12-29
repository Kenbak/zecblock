\set ON_ERROR_STOP on
-- One bounded batch of the transaction details backfill on the analytics store.
-- Usage: psql -X -d ask_analytics -v lo=0 -v hi=4999 -f transaction-details-backfill-v1.sql
-- Copies the staged mainnet export (analytics_meta.transaction_details_backfill,
-- every transaction) into rows that have none yet. vout_count is never NULL on
-- the source, so NULL marks an untouched row and a replicated value always wins.
-- One short transaction per range; rerunning a range changes nothing.
-- As in transaction-actions-backfill-v1.sql, the store's row triggers on
-- public.transactions are disabled inside the transaction only: these columns
-- change no height, hash, time, fee or membership that they protect. The lock
-- makes the apply worker wait for the batch; readers are not blocked.
BEGIN;
SET LOCAL lock_timeout='3s';SET LOCAL statement_timeout='45s';
SET LOCAL enable_hashjoin=off;SET LOCAL enable_mergejoin=off;SET LOCAL enable_seqscan=off;
DO $$BEGIN
 IF current_database()<>'ask_analytics' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR to_regclass('analytics_meta.transaction_details_backfill') IS NULL
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('version','expiry_height','vin_count','vout_count','sapling_spend_count','sapling_output_count','sprout_joinsplit_count') AND NOT attisdropped)<>7
 THEN RAISE EXCEPTION 'Staged transaction details export and transaction-details-v1.sql required';END IF;
 IF EXISTS(SELECT FROM pg_trigger WHERE tgrelid='public.transactions'::regclass AND NOT tgisinternal AND tgtype::integer&17=17
   AND (tgenabled<>'A' OR tgname NOT IN('ask_track_change','ask_summary_day','ask_address_day')))
 THEN RAISE EXCEPTION 'Unexpected row UPDATE trigger on public.transactions';END IF;
END$$;
CREATE TEMP TABLE transaction_details_paused ON COMMIT DROP AS
 SELECT tgname FROM pg_trigger WHERE tgrelid='public.transactions'::regclass AND NOT tgisinternal AND tgtype::integer&17=17;
DO $$DECLARE n name;BEGIN
 FOR n IN SELECT tgname FROM transaction_details_paused LOOP EXECUTE format('ALTER TABLE public.transactions DISABLE TRIGGER %I',n);END LOOP;
END$$;
UPDATE public.transactions t SET (version,expiry_height,vin_count,vout_count,sapling_spend_count,sapling_output_count,sprout_joinsplit_count)=(b.version,b.expiry_height,b.vin_count,b.vout_count,b.sapling_spend_count,b.sapling_output_count,b.sprout_joinsplit_count)
 FROM analytics_meta.transaction_details_backfill b
 WHERE t.txid=b.txid AND b.block_height BETWEEN :lo AND :hi AND t.vout_count IS NULL;
DO $$DECLARE n name;BEGIN
 FOR n IN SELECT tgname FROM transaction_details_paused LOOP EXECUTE format('ALTER TABLE public.transactions ENABLE ALWAYS TRIGGER %I',n);END LOOP;
 IF EXISTS(SELECT FROM pg_trigger g JOIN transaction_details_paused p USING(tgname) WHERE g.tgrelid='public.transactions'::regclass AND g.tgenabled<>'A')
 THEN RAISE EXCEPTION 'Trigger restore failed';END IF;
END$$;
COMMIT;
