-- networks: mainnet, testnet
-- Address clusters (common-input ownership) for the address page's
-- "Address connections" tab: /api/address/:address/graph reads them, and
-- server/jobs/compute-address-clusters.js rebuilds them (TRUNCATE + INSERT).
--
-- Mainnet has had these tables since before migrations tracked them; Testnet
-- and the Bonsai Testnet databases cloned from it never got them, so the tab
-- failed there with 'relation "address_clusters" does not exist'. Definitions
-- match mainnet's (pg_dump --schema-only, 2026-12-08). IF NOT EXISTS keeps this
-- a no-op where they already exist.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE TABLE IF NOT EXISTS public.address_cluster_meta (
  cluster_id bigint NOT NULL PRIMARY KEY,
  member_count integer DEFAULT 0 NOT NULL,
  total_tx_count bigint DEFAULT 0,
  label text,
  updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.address_clusters (
  address text NOT NULL PRIMARY KEY,
  cluster_id bigint NOT NULL,
  updated_at timestamp with time zone DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_address_clusters_cluster_id ON public.address_clusters USING btree (cluster_id);

-- Readers of `blocks` may read the clusters; its writers may rebuild them.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'blocks' AND grantee <> 'PUBLIC'
  LOOP
    IF has_table_privilege(r.grantee, 'public.blocks', 'SELECT') THEN
      EXECUTE format('GRANT SELECT ON public.address_clusters, public.address_cluster_meta TO %I', r.grantee);
    END IF;
    IF has_table_privilege(r.grantee, 'public.blocks', 'INSERT') OR has_table_privilege(r.grantee, 'public.blocks', 'UPDATE') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON public.address_clusters, public.address_cluster_meta TO %I', r.grantee);
    END IF;
  END LOOP;
END $$;
COMMIT;
