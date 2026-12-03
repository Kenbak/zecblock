\set ON_ERROR_STOP on
-- Height-window index for address_activity (owner-approved 2026-12-03).
-- Zift questions often bound address_activity by block height ("the last N
-- blocks", "since NU7"); the existing indexes cover txid, time and address but
-- not height, so a height window read all ~290M rows (EXPLAIN: 4.8M cost units
-- for one day of blocks versus 218K for the same timestamp window).
-- CONCURRENTLY keeps logical replication and live queries running. Run as the
-- database superuser outside a transaction; it cannot run inside BEGIN.
DO $$BEGIN IF current_database()<>'ask_analytics' OR pg_is_in_recovery() OR to_regclass('public.address_transactions') IS NULL THEN RAISE EXCEPTION 'Dedicated analytics store with address_transactions required';END IF;END$$;
SET maintenance_work_mem='4GB';
SET statement_timeout=0;
-- The server's global temp_file_limit (256 MB) is too small for this sort;
-- raise it for this superuser session only.
SET temp_file_limit='64GB';
CREATE INDEX CONCURRENTLY IF NOT EXISTS ask_address_activity_height_idx ON public.address_transactions(block_height,txid);
ANALYZE public.address_transactions;
-- An interrupted CONCURRENTLY build leaves an INVALID index: check
-- pg_index.indisvalid, drop it with the rollback file and run this again.
SELECT indexrelid::regclass, indisvalid FROM pg_index WHERE indexrelid='public.ask_address_activity_height_idx'::regclass;
