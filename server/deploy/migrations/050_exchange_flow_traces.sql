-- networks: mainnet, testnet
-- Exchange flow traces v1: one step beyond each classified exchange event.
-- Additive: one new table. Written by server/jobs/refresh-exchange-flows.js
-- (store.traceEvents); read by /v1/exchange-flows/traces.
--
-- Withdrawals, followed forward for 7 days from the withdrawal block:
--   shielded  value shielded straight away, or the share of a recipient output
--             whose spending transaction (within 7 days) moved value into a
--             shielded pool, apportioned by that transaction's transparent inputs
--   moved     the rest of a recipient output spent within 7 days
--   held      a recipient output not spent within 7 days
-- Deposits, followed back one step, apportioned over the deposit amount:
--   shielded     value leaving a shielded pool in the deposit transaction
--   mining       transparent inputs spending a coinbase (block reward) output
--   transparent  other transparent inputs
--
-- Per event, the categories sum exactly to exchange_flows.amount_zat. An event
-- with no row is not traced yet (a withdrawal younger than 7 days, or backlog),
-- never zero. Rows follow their event: any rewrite of exchange_flows deletes
-- and re-inserts the event, and the cascade drops its trace for re-tracing.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE TABLE IF NOT EXISTS public.exchange_flow_traces (
  txid text NOT NULL,
  entity text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('deposit','withdrawal')),
  category text NOT NULL CHECK (
    (direction = 'withdrawal' AND category IN ('shielded','moved','held'))
    OR (direction = 'deposit' AND category IN ('shielded','mining','transparent'))),
  day date NOT NULL,
  amount_zat bigint NOT NULL CHECK (amount_zat > 0),
  PRIMARY KEY (txid, entity, direction, category),
  FOREIGN KEY (txid, entity, direction) REFERENCES public.exchange_flows (txid, entity, direction) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_exchange_flow_traces_day_entity ON public.exchange_flow_traces (day, entity);

-- Readers of blocks may read the new table; writers of blocks may maintain
-- it. Never copy PUBLIC grants.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'blocks' AND grantee <> 'PUBLIC'
  LOOP
    IF has_table_privilege(r.grantee, 'public.blocks', 'SELECT') THEN
      EXECUTE format('GRANT SELECT ON public.exchange_flow_traces TO %I', r.grantee);
    END IF;
    IF has_table_privilege(r.grantee, 'public.blocks', 'INSERT') OR has_table_privilege(r.grantee, 'public.blocks', 'UPDATE') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.exchange_flow_traces TO %I', r.grantee);
    END IF;
  END LOOP;
END $$;
COMMIT;
