-- networks: mainnet, testnet
-- Revived transparent supply on the daily UTXO-age summary.
-- Additive analytics only; no change to indexer-owned blocks, transactions,
-- inputs or outputs, and no reader grant change.
--
-- The explorer's compute-utxo-age and analytics-history jobs write these
-- columns: the value of transparent outputs (value > 0) spent on that UTC day
-- at least 365 whole UTC days after their creation day, split by that age:
--   revived_1_2y_zat   365–729 days
--   revived_2_3y_zat   730–1094 days
--   revived_3_5y_zat   1095–1824 days
--   revived_gt_5y_zat  1825+ days
-- Units: integer zatoshis. NULL means not yet computed for that date (rows
-- written before this migration until a backfill reaches them), never zero.
-- Change outputs and self-transfers count: revived value is movement of old
-- outputs, not proof of selling. Shielded notes are not observable.
--
-- utxo_age_daily predates the numbered migrations and exists only where the
-- explorer analytics jobs run. Where it is absent this migration is a no-op.
-- Adding nullable columns without defaults is metadata-only; the CHECKs scan
-- about one row per day since 2016 (~3,700 rows).
-- The Ask analytics feed publishes a reviewed column list, so these columns
-- are not replicated until a separate, owner-approved feed change.

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
DO $$
BEGIN
  IF to_regclass('public.utxo_age_daily') IS NULL THEN
    RAISE NOTICE 'utxo_age_daily is absent; revived-supply columns skipped';
    RETURN;
  END IF;
  ALTER TABLE public.utxo_age_daily
    ADD COLUMN IF NOT EXISTS revived_1_2y_zat bigint CHECK (revived_1_2y_zat >= 0),
    ADD COLUMN IF NOT EXISTS revived_2_3y_zat bigint CHECK (revived_2_3y_zat >= 0),
    ADD COLUMN IF NOT EXISTS revived_3_5y_zat bigint CHECK (revived_3_5y_zat >= 0),
    ADD COLUMN IF NOT EXISTS revived_gt_5y_zat bigint CHECK (revived_gt_5y_zat >= 0);
  COMMENT ON COLUMN public.utxo_age_daily.revived_1_2y_zat IS 'Zatoshis of transparent outputs spent this UTC day 365-729 days after their creation day. NULL = not computed. Not proof of selling.';
  COMMENT ON COLUMN public.utxo_age_daily.revived_2_3y_zat IS 'Zatoshis of transparent outputs spent this UTC day 730-1094 days after their creation day. NULL = not computed. Not proof of selling.';
  COMMENT ON COLUMN public.utxo_age_daily.revived_3_5y_zat IS 'Zatoshis of transparent outputs spent this UTC day 1095-1824 days after their creation day. NULL = not computed. Not proof of selling.';
  COMMENT ON COLUMN public.utxo_age_daily.revived_gt_5y_zat IS 'Zatoshis of transparent outputs spent this UTC day 1825+ days after their creation day. NULL = not computed. Not proof of selling.';
END $$;
COMMIT;
