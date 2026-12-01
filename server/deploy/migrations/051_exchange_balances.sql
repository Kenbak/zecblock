-- networks: mainnet, testnet
-- Exchange balances v1: ZEC held at labelled exchange and custody wallets,
-- per UTC day. Additive: two new tables. Written by
-- server/jobs/refresh-exchange-flows.js (server/lib/exchange-balances.js);
-- read by /v1/exchange-flows/balances.
--
-- exchange_balance_daily holds the exact change in the transparent balance of
-- every address labelled for a named entity, per UTC day of the canonical
-- block (received outputs minus spent inputs, including the entity's own
-- moves, change and transfers to other labelled entities). An entity's
-- balance at the end of a day is the sum of its deltas up to that day. A day
-- with no row is a true zero change.
--
-- The rows always describe the label set in exchange_balance_state: a label
-- change rebuilds them in one transaction, so history moves with the labels
-- (adding a wallet adds its whole past). Days after through_time are unknown.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE TABLE IF NOT EXISTS public.exchange_balance_daily (
  entity text NOT NULL,
  day date NOT NULL,
  delta_zat bigint NOT NULL,
  PRIMARY KEY (entity, day)
);
CREATE INDEX IF NOT EXISTS idx_exchange_balance_daily_day ON public.exchange_balance_daily (day);

CREATE TABLE IF NOT EXISTS public.exchange_balance_state (
  id integer PRIMARY KEY CHECK (id = 1),
  label_version text NOT NULL,
  through_height integer NOT NULL,
  through_hash text NOT NULL,
  through_time bigint NOT NULL,
  rebuilt_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Readers of blocks may read the new tables; writers of blocks may maintain
-- them. Never copy PUBLIC grants.
DO $$
DECLARE r record; t text;
BEGIN
  FOR r IN SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'blocks' AND grantee <> 'PUBLIC'
  LOOP
    FOREACH t IN ARRAY ARRAY['exchange_balance_daily', 'exchange_balance_state'] LOOP
      IF has_table_privilege(r.grantee, 'public.blocks', 'SELECT') THEN
        EXECUTE format('GRANT SELECT ON public.%I TO %I', t, r.grantee);
      END IF;
      IF has_table_privilege(r.grantee, 'public.blocks', 'INSERT') OR has_table_privilege(r.grantee, 'public.blocks', 'UPDATE') THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO %I', t, r.grantee);
      END IF;
    END LOOP;
  END LOOP;
END $$;
COMMIT;
