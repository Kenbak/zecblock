-- networks: mainnet, testnet
-- Shielded pool sources: snapshot of the exchange-label map the stored daily
-- rows were classified with. A label-only change is diffed against it so the
-- refresh job re-classifies only the transactions touching changed addresses
-- (old labels subtracted, new labels added) instead of a full rebuild.
-- Written by server/lib/pool-sources.js. Additive: one new table.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE TABLE IF NOT EXISTS public.shielded_pool_source_labels (
  address text PRIMARY KEY,
  entity text NOT NULL
);

-- Readers of blocks may read it; writers of blocks may maintain it. Never copy PUBLIC grants.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'blocks' AND grantee <> 'PUBLIC'
  LOOP
    IF has_table_privilege(r.grantee, 'public.blocks', 'SELECT') THEN
      EXECUTE format('GRANT SELECT ON public.shielded_pool_source_labels TO %I', r.grantee);
    END IF;
    IF has_table_privilege(r.grantee, 'public.blocks', 'INSERT') OR has_table_privilege(r.grantee, 'public.blocks', 'UPDATE') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.shielded_pool_source_labels TO %I', r.grantee);
    END IF;
  END LOOP;
END $$;
COMMIT;
