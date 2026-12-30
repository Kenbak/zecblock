-- networks: mainnet
-- Expiry height of each transaction our node's mempool received, so a
-- transaction that never confirms can be reported as expired instead of
-- unknown. The bytes of an unmined transaction are gone once it leaves the
-- mempool, so this is saved on arrival.
--
-- Writer: the public API's mempool stream handler (server/api/server.js), the
-- only process that already loads each arriving transaction. It may INSERT and
-- nothing else. compute-confirmation-waits.js deletes rows after 90 days.
-- Transactions without an expiry height (0) are not stored.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS public.mempool_expiries (
    txid text PRIMARY KEY CHECK (txid ~ '^[0-9a-f]{64}$'),
    expiry_height bigint NOT NULL CHECK (expiry_height > 0),
    received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mempool_expiries_received_idx ON public.mempool_expiries (received_at);
COMMENT ON TABLE public.mempool_expiries IS
  'Expiry height of transactions received by the API node''s mempool. A row says nothing about confirmation: check transactions.';

REVOKE ALL ON public.mempool_expiries FROM PUBLIC;
DO $$
DECLARE r record;
BEGIN
  -- Readers of `blocks` may read; writers of `blocks` (the jobs) also prune.
  FOR r IN SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'blocks' AND grantee <> 'PUBLIC'
  LOOP
    CONTINUE WHEN r.grantee LIKE 'zecblock\_capture\_%';
    IF has_table_privilege(r.grantee, 'public.blocks', 'SELECT') THEN
      EXECUTE format('GRANT SELECT ON public.mempool_expiries TO %I', r.grantee);
    END IF;
    IF has_table_privilege(r.grantee, 'public.blocks', 'INSERT') OR has_table_privilege(r.grantee, 'public.blocks', 'UPDATE') THEN
      EXECUTE format('GRANT DELETE ON public.mempool_expiries TO %I', r.grantee);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zecblock_api') THEN
    GRANT SELECT, INSERT ON public.mempool_expiries TO zecblock_api;
  END IF;
END $$;
COMMIT;
