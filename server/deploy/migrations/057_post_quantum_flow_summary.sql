-- networks: mainnet, testnet
-- Post-quantum (Bonsai, NU8) flow summary: the per-block totals behind
-- /api/quantum/stats, so the endpoint reads a small summary instead of
-- reclassifying every Bonsai transaction on each request.
-- Additive: new tables only. Written by server/jobs/refresh-post-quantum-flows.js;
-- classifier in server/api/lib/post-quantum-flows.js, store and reader in
-- server/lib/post-quantum-flow-summary.js. Until the job's first run the API
-- keeps computing flows live (free before NU8).
--
-- Rows are keyed by (height, block_hash). Readers join them to `blocks` on
-- both columns, so rows of a block that a reorg replaced stop counting at
-- once; the job deletes them when it summarises the replacement. Amounts are
-- exact zatoshi integers.
BEGIN;
SET LOCAL lock_timeout = '2s';

-- One row per summarised block at or above the state's coverage_from, with or
-- without Bonsai activity: a canonical block without a row is not summarised yet.
CREATE TABLE IF NOT EXISTS public.post_quantum_flow_blocks (
  height integer NOT NULL,
  block_hash text NOT NULL,
  block_time bigint NOT NULL,
  bonsai_txs integer NOT NULL CHECK (bonsai_txs >= 0),
  bonsai_bytes bigint NOT NULL CHECK (bonsai_bytes >= 0),
  bonsai_fees_zat bigint NOT NULL CHECK (bonsai_fees_zat >= 0),
  PRIMARY KEY (height, block_hash)
);

-- Per block, flow kind and shielded pool: value in zatoshis and the number of
-- transactions with that flow. pool is '' for flows without a shielded side.
CREATE TABLE IF NOT EXISTS public.post_quantum_flow_amounts (
  height integer NOT NULL,
  block_hash text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('fromShielded','fromLegacy','fromMining','toShielded','toLegacy','toFee')),
  pool text NOT NULL DEFAULT '' CHECK (pool IN ('','sapling','orchard','ironwood','mixed')),
  amount_zat bigint NOT NULL CHECK (amount_zat > 0),
  tx_count integer NOT NULL CHECK (tx_count > 0),
  PRIMARY KEY (height, block_hash, kind, pool)
);

-- Legacy transparent addresses whose value moved into Bonsai coins, per block.
CREATE TABLE IF NOT EXISTS public.post_quantum_legacy_sources (
  height integer NOT NULL,
  block_hash text NOT NULL,
  address text NOT NULL,
  PRIMARY KEY (height, block_hash, address)
);

-- Single-row job state. coverage_from: first summarised height (no Bonsai
-- coin exists below it). through_height: highest summarised height.
CREATE TABLE IF NOT EXISTS public.post_quantum_flow_state (
  id smallint PRIMARY KEY CHECK (id = 1),
  version text,
  coverage_from integer,
  through_height integer,
  last_run_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.post_quantum_flow_state(id) VALUES (1) ON CONFLICT DO NOTHING;

-- Readers of blocks may read the new tables; writers of blocks may maintain
-- them. Never copy PUBLIC grants.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'blocks' AND grantee <> 'PUBLIC'
  LOOP
    IF has_table_privilege(r.grantee, 'public.blocks', 'SELECT') THEN
      EXECUTE format('GRANT SELECT ON public.post_quantum_flow_blocks, public.post_quantum_flow_amounts, public.post_quantum_legacy_sources, public.post_quantum_flow_state TO %I', r.grantee);
    END IF;
    IF has_table_privilege(r.grantee, 'public.blocks', 'INSERT') OR has_table_privilege(r.grantee, 'public.blocks', 'UPDATE') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.post_quantum_flow_blocks, public.post_quantum_flow_amounts, public.post_quantum_legacy_sources, public.post_quantum_flow_state TO %I', r.grantee);
    END IF;
  END LOOP;
END $$;
COMMIT;
