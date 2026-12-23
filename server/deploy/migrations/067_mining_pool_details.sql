-- networks: mainnet, testnet
-- Per-pool totals of each completed UTC day, next to the block counts already
-- kept in analytics_history_daily.mining_pool_blocks.
--
-- Array of { address, tag, blocks, fees_zat, first_ts, last_ts }: one entry per
-- payout address or coinbase tag that names a pool, plus one entry without
-- either for all other blocks. fees_zat is an integer zatoshi string; the
-- timestamps are Unix seconds of the first and last such block of the day.
-- NULL means not yet computed (run server/scripts/backfill-mining-pool-details.js).
--
-- Adding a nullable column without a default is metadata-only. The Ask feed
-- publishes a reviewed column list, so this column is not replicated. Where the
-- analytics tables are absent this migration is a no-op.

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
DO $$
BEGIN
  IF to_regclass('public.analytics_history_daily') IS NULL THEN
    RAISE NOTICE 'analytics_history_daily is absent; mining pool details skipped';
    RETURN;
  END IF;
  ALTER TABLE public.analytics_history_daily ADD COLUMN IF NOT EXISTS mining_pool_details jsonb;
  COMMENT ON COLUMN public.analytics_history_daily.mining_pool_details IS 'Blocks, fees (zatoshis) and first/last block time per pool payout address or coinbase tag on this UTC day. NULL = not computed.';
END $$;
COMMIT;
