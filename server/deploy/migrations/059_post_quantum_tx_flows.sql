-- networks: mainnet, testnet
-- Post-quantum (Bonsai, NU8) per-transaction directions and legacy-source
-- amounts, for the /txs post-quantum sub-filters and the "exposed ZEC moved
-- into post-quantum" figure. Written by server/jobs/refresh-post-quantum-flows.js
-- (store server/lib/post-quantum-flow-summary.js, VERSION pq-flows-v2, which
-- rebuilds the summary after this migration).
--
-- Additive: one new table and two nullable columns on 057's table. Rows are
-- keyed by (height, block_hash) like 057's and read joined to `blocks`.
BEGIN;
SET LOCAL lock_timeout = '2s';

-- One row per canonical Bonsai transaction summarised by the job.
-- flow: 'into' (creates Bonsai coins only), 'out' (spends Bonsai coins only)
-- or 'within' (both; legacy sides decide as in lib/bonsai-sql bonsaiFlowSql).
-- with_shielded: the transaction also moves value into or out of a shielded pool.
CREATE TABLE IF NOT EXISTS public.post_quantum_tx_flows (
  height integer NOT NULL,
  block_hash text NOT NULL,
  txid text NOT NULL,
  tx_index integer NOT NULL,
  flow text NOT NULL CHECK (flow IN ('into','out','within')),
  with_shielded boolean NOT NULL,
  PRIMARY KEY (height, block_hash, txid)
);
CREATE INDEX IF NOT EXISTS idx_post_quantum_tx_flows_flow
  ON public.post_quantum_tx_flows (flow, height DESC, tx_index DESC);
CREATE INDEX IF NOT EXISTS idx_post_quantum_tx_flows_shielded
  ON public.post_quantum_tx_flows (height DESC, tx_index DESC) WHERE with_shielded;

-- Value each legacy transparent address moved into Bonsai coins in the block,
-- and whether that address's public key was already on-chain before the block
-- (an earlier spend, or a key in an earlier output script). NULL on rows from
-- before this migration; the job rebuilds them.
ALTER TABLE public.post_quantum_legacy_sources
  ADD COLUMN IF NOT EXISTS amount_zat bigint CHECK (amount_zat >= 0),
  ADD COLUMN IF NOT EXISTS key_was_exposed boolean;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'blocks' AND grantee <> 'PUBLIC'
  LOOP
    IF has_table_privilege(r.grantee, 'public.blocks', 'SELECT') THEN
      EXECUTE format('GRANT SELECT ON public.post_quantum_tx_flows TO %I', r.grantee);
    END IF;
    IF has_table_privilege(r.grantee, 'public.blocks', 'INSERT') OR has_table_privilege(r.grantee, 'public.blocks', 'UPDATE') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.post_quantum_tx_flows TO %I', r.grantee);
    END IF;
  END LOOP;
END $$;
COMMIT;
