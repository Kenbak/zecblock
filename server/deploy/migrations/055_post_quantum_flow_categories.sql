-- Post-quantum (Bonsai, NU8) categories for the derived flow tables.
-- Additive: only widens CHECK constraints so the explorer jobs can write
-- 'post_quantum'. No data change; every existing row already satisfies the
-- wider constraints. Before NU8 no row uses the new value.
--
--   exchange_flows.counterparty           + 'post_quantum'  (046)
--   exchange_flow_traces.category         + 'post_quantum' for both directions (050)
--   crosschain_shielding.arrival          + 'post_quantum'  (044, mainnet only)
--
-- Each table is optional (crosschain_shielding exists on mainnet only, the
-- exchange tables wherever 046/050 ran), so every step is guarded. The old
-- constraints were created inline and carry generated names; they are found
-- by column and dropped, then replaced by named ones.
-- Pool sources (048) need no migration: their category is unconstrained text;
-- the classifier version bump requires `refresh-pool-sources --rebuild`.
BEGIN;
SET LOCAL lock_timeout = '2s';

DO $$
DECLARE c record;
BEGIN
  IF to_regclass('public.exchange_flows') IS NOT NULL THEN
    FOR c IN SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.exchange_flows'::regclass AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%counterparty%'
    LOOP
      EXECUTE format('ALTER TABLE public.exchange_flows DROP CONSTRAINT %I', c.conname);
    END LOOP;
    ALTER TABLE public.exchange_flows ADD CONSTRAINT exchange_flows_counterparty_check
      CHECK (counterparty IN ('transparent','shielded','post_quantum','mixed'));
  END IF;

  IF to_regclass('public.exchange_flow_traces') IS NOT NULL THEN
    FOR c IN SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.exchange_flow_traces'::regclass AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%category%'
    LOOP
      EXECUTE format('ALTER TABLE public.exchange_flow_traces DROP CONSTRAINT %I', c.conname);
    END LOOP;
    ALTER TABLE public.exchange_flow_traces ADD CONSTRAINT exchange_flow_traces_category_check CHECK (
      (direction = 'withdrawal' AND category IN ('shielded','post_quantum','moved','held'))
      OR (direction = 'deposit' AND category IN ('shielded','mining','post_quantum','transparent')));
  END IF;

  IF to_regclass('public.crosschain_shielding') IS NOT NULL THEN
    FOR c IN SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.crosschain_shielding'::regclass AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%arrival = ANY%'
        AND pg_get_constraintdef(oid) LIKE '%no_zec_tx%'
    LOOP
      EXECUTE format('ALTER TABLE public.crosschain_shielding DROP CONSTRAINT %I', c.conname);
    END LOOP;
    ALTER TABLE public.crosschain_shielding ADD CONSTRAINT crosschain_shielding_arrival_check
      CHECK (arrival IN ('no_zec_tx','tx_not_indexed','unmatched','shielded','transparent','post_quantum'));
    -- A post-quantum delivery, like a transparent one, has its transaction and block time.
    ALTER TABLE public.crosschain_shielding DROP CONSTRAINT IF EXISTS crosschain_shielding_post_quantum_delivery_check;
    ALTER TABLE public.crosschain_shielding ADD CONSTRAINT crosschain_shielding_post_quantum_delivery_check
      CHECK (arrival <> 'post_quantum' OR (zec_txid IS NOT NULL AND arrival_block_time IS NOT NULL
        AND delivered_zat IS NOT NULL AND amount_source = 'chain_output'));
  END IF;
END $$;

COMMIT;
