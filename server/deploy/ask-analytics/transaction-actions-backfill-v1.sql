\set ON_ERROR_STOP on
-- One bounded batch of the transaction-actions.md backfill on the analytics store.
-- Usage: psql -X -d ask_analytics -v lo=1687104 -v hi=1697103 -f transaction-actions-backfill-v1.sql
-- Copies orchard_actions/ironwood_actions from the staged mainnet export
-- (analytics_meta.transaction_actions_backfill, flagged rows only) into rows whose
-- value is still NULL. A value replicated after the source step wins: COALESCE
-- keeps it. Each run is one short transaction; rerunning a range changes nothing,
-- so a failed or interrupted run is resumed by running the same range again.
--
-- The store's AFTER row triggers on public.transactions (admission dirty heights,
-- activity/flow and address summary dirty days) would mark every touched height
-- and date dirty: about 1.8M rows would hold admission for thousands of runs and
-- hide the summaries for all history. An action count changes no height, hash,
-- time, fee or membership those triggers protect, so this transaction disables
-- exactly those triggers, updates, and re-enables them as ENABLE ALWAYS before
-- COMMIT. Other sessions never see them disabled: ALTER TABLE ... TRIGGER holds
-- SHARE ROW EXCLUSIVE on public.transactions until COMMIT, so the apply worker's
-- writes wait (readers do not), and an error rolls the disable back with the
-- batch. Any other row UPDATE trigger, or one not enabled ALWAYS, makes it refuse.
BEGIN;
SET LOCAL lock_timeout='500ms';SET LOCAL statement_timeout='20s';
-- Walk the staged range and look each row up by primary key. Left to itself the
-- planner hash-joins or seq-scans all of public.transactions per batch, which
-- spills past temp_file_limit or times out on dense (2022) ranges.
SET LOCAL enable_hashjoin=off;SET LOCAL enable_mergejoin=off;SET LOCAL enable_seqscan=off;
DO $$BEGIN
 IF current_database()<>'ask_analytics' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND rolsuper)
 OR to_regclass('analytics_meta.transaction_actions_backfill') IS NULL
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('orchard_actions','ironwood_actions') AND NOT attisdropped)<>2
 THEN RAISE EXCEPTION 'Staged transaction action export and transaction-actions-v1.sql required';END IF;
 IF EXISTS(SELECT FROM pg_trigger WHERE tgrelid='public.transactions'::regclass AND NOT tgisinternal AND tgtype::integer&17=17
   AND (tgenabled<>'A' OR tgname NOT IN('ask_track_change','ask_summary_day','ask_address_day')))
 THEN RAISE EXCEPTION 'Unexpected row UPDATE trigger on public.transactions';END IF;
END$$;
CREATE TEMP TABLE transaction_actions_paused ON COMMIT DROP AS
 SELECT tgname FROM pg_trigger WHERE tgrelid='public.transactions'::regclass AND NOT tgisinternal AND tgtype::integer&17=17;
DO $$DECLARE n name;BEGIN
 FOR n IN SELECT tgname FROM transaction_actions_paused LOOP EXECUTE format('ALTER TABLE public.transactions DISABLE TRIGGER %I',n);END LOOP;
END$$;
UPDATE public.transactions t SET orchard_actions=coalesce(t.orchard_actions,b.orchard_actions),ironwood_actions=coalesce(t.ironwood_actions,b.ironwood_actions)
 FROM analytics_meta.transaction_actions_backfill b
 WHERE t.txid=b.txid AND b.block_height BETWEEN :lo AND :hi AND (t.orchard_actions IS NULL OR t.ironwood_actions IS NULL);
DO $$DECLARE n name;BEGIN
 FOR n IN SELECT tgname FROM transaction_actions_paused LOOP EXECUTE format('ALTER TABLE public.transactions ENABLE ALWAYS TRIGGER %I',n);END LOOP;
 IF EXISTS(SELECT FROM pg_trigger g JOIN transaction_actions_paused p USING(tgname) WHERE g.tgrelid='public.transactions'::regclass AND g.tgenabled<>'A')
 THEN RAISE EXCEPTION 'Trigger restore failed';END IF;
END$$;
COMMIT;
