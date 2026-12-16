-- networks: mainnet, testnet
-- Daily snapshot of the quantum-exposed transparent balance, for the /quantum
-- trend (is the exposed total shrinking as coins move to Bonsai?). The figure
-- is computed for the current tip only, so history starts when the job first
-- runs; there is no backfill. server/jobs/snapshot-quantum-exposure.js
-- rewrites the current UTC day's row on each run, so a completed day keeps the
-- last snapshot taken that day. `breakdown` is the full /api/quantum/exposure
-- payload at that snapshot (the live query scans every exposed address, ~15 s
-- on mainnet), so the API serves the latest row. Amounts are integer zatoshis.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE TABLE IF NOT EXISTS public.quantum_exposure_daily (
  day date NOT NULL PRIMARY KEY,
  height integer NOT NULL,
  exposed_zat bigint NOT NULL CHECK (exposed_zat >= 0),
  exposed_addresses bigint NOT NULL CHECK (exposed_addresses >= 0),
  exposed_outputs bigint NOT NULL CHECK (exposed_outputs >= 0),
  exchange_zat bigint NOT NULL CHECK (exchange_zat >= 0),
  idle_5y_zat bigint NOT NULL CHECK (idle_5y_zat >= 0),
  breakdown jsonb NOT NULL,
  captured_at timestamp with time zone NOT NULL DEFAULT now()
);

-- Readers of `blocks` may read the snapshot; its writers may write it.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'blocks' AND grantee <> 'PUBLIC'
  LOOP
    IF has_table_privilege(r.grantee, 'public.blocks', 'SELECT') THEN
      EXECUTE format('GRANT SELECT ON public.quantum_exposure_daily TO %I', r.grantee);
    END IF;
    IF has_table_privilege(r.grantee, 'public.blocks', 'INSERT') OR has_table_privilege(r.grantee, 'public.blocks', 'UPDATE') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.quantum_exposure_daily TO %I', r.grantee);
    END IF;
  END LOOP;
END $$;
COMMIT;
