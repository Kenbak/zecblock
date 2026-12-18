-- networks: mainnet, testnet
-- 063: Mempool arrival receipts and historical confirmation waits.
--
-- Writers:
--   * `zecblock-indexer mempool-record --observer <name>` (zecblock-rust) runs
--     beside the block collector on nodes ZecBlock operates and writes
--     mempool_observer_sessions and mempool_receipts. Partner observers do not
--     record mempool data (owner decision 2026-12-18); their capture roles
--     (zecblock_capture_ext_*) are never granted these tables.
--   * server/jobs/compute-confirmation-waits.js derives confirmation_wait_blocks
--     and transaction_waits from the receipts, canonical blocks and the
--     existing block capture receipts of the same observers.
--
-- Times are receipt times at our observers (collector clock, millisecond
-- precision), not network arrival times. Observer names match
-- block_capture_observers.observer and are never served publicly.
-- A transaction's arrival is its earliest stream receipt across observers.
-- `snapshot` receipts come from getrawmempool after (re)connecting: their
-- arrival time is unknown, so they never produce a measured wait.
-- Fees are integer zatoshis. conv_actions is a lower bound on ZIP 317 logical
-- actions (transparent part approximated by max(vin, vout)); NULL = unknown.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '120s';

CREATE TABLE IF NOT EXISTS public.mempool_observer_sessions (
    observer text NOT NULL,
    session_id text NOT NULL,
    network text NOT NULL CHECK (network IN ('mainnet', 'testnet')),
    started_at timestamptz NOT NULL,
    heartbeat_at timestamptz NOT NULL,
    ended_at timestamptz,
    end_reason text,
    snapshot_count integer NOT NULL DEFAULT 0 CHECK (snapshot_count >= 0),
    PRIMARY KEY (observer, session_id),
    CHECK (heartbeat_at >= started_at),
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);
COMMENT ON TABLE public.mempool_observer_sessions IS
  'One row per mempool stream session of a ZecBlock-operated observer. The session observed the mempool live from started_at (stream open and snapshot reconciled) until coalesce(ended_at, heartbeat_at).';

CREATE TABLE IF NOT EXISTS public.mempool_receipts (
    observer text NOT NULL,
    txid text NOT NULL CHECK (txid ~ '^[0-9a-f]{64}$'),
    network text NOT NULL CHECK (network IN ('mainnet', 'testnet')),
    session_id text NOT NULL,
    first_received_at timestamptz NOT NULL,
    source text NOT NULL CHECK (source IN ('stream', 'snapshot')),
    arrival_tip_height bigint CHECK (arrival_tip_height >= 0),
    mempool_count integer CHECK (mempool_count >= 0),
    removed_at timestamptz,
    removal text CHECK (removal IN ('mined', 'invalidated')),
    PRIMARY KEY (observer, txid),
    CHECK ((removed_at IS NULL) = (removal IS NULL))
);
COMMENT ON COLUMN public.mempool_receipts.first_received_at IS
  'First receipt by this observer (stream: time the ADDED event arrived, before any RPC; snapshot: time of the reconcile, arrival unknown). A later re-admission keeps it.';
COMMENT ON COLUMN public.mempool_receipts.mempool_count IS
  'Transactions in this observer''s mempool view at receipt, excluding this one. NULL when unknown.';
CREATE INDEX IF NOT EXISTS mempool_receipts_txid_idx ON public.mempool_receipts (txid);
CREATE INDEX IF NOT EXISTS mempool_receipts_received_idx ON public.mempool_receipts (first_received_at);

CREATE TABLE IF NOT EXISTS public.confirmation_wait_blocks (
    height bigint PRIMARY KEY CHECK (height >= 0),
    hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
    network text NOT NULL CHECK (network IN ('mainnet', 'testnet')),
    header_time timestamptz NOT NULL,
    block_seen_at timestamptz,
    covered boolean NOT NULL,
    uncovered_reason text CHECK (uncovered_reason IN ('not_watching', 'block_not_seen', 'previous_not_seen')),
    transactions integer NOT NULL CHECK (transactions >= 0),
    observers smallint NOT NULL DEFAULT 0 CHECK (observers >= 0),
    computed_at timestamptz NOT NULL DEFAULT now(),
    CHECK (covered = (uncovered_reason IS NULL))
);
COMMENT ON COLUMN public.confirmation_wait_blocks.header_time IS
  'Miner-written header time. Used only to place blocks without a receipt in a reporting window, never as a wait endpoint.';
CREATE INDEX IF NOT EXISTS confirmation_wait_blocks_seen_idx ON public.confirmation_wait_blocks (block_seen_at);
CREATE INDEX IF NOT EXISTS confirmation_wait_blocks_window_idx ON public.confirmation_wait_blocks ((COALESCE(block_seen_at, header_time)));

CREATE TABLE IF NOT EXISTS public.transaction_waits (
    txid text PRIMARY KEY CHECK (txid ~ '^[0-9a-f]{64}$'),
    network text NOT NULL CHECK (network IN ('mainnet', 'testnet')),
    block_height bigint NOT NULL REFERENCES public.confirmation_wait_blocks(height) ON DELETE CASCADE,
    status text NOT NULL CHECK (status IN ('measured', 'unseen', 'censored', 'inconsistent')),
    arrived_at timestamptz,
    block_seen_at timestamptz NOT NULL,
    wait_ms bigint CHECK (wait_ms >= 0),
    blocks_waited integer CHECK (blocks_waited >= 1),
    observer_count smallint NOT NULL DEFAULT 0 CHECK (observer_count >= 0),
    arrival_spread_ms bigint CHECK (arrival_spread_ms >= 0),
    mempool_count integer CHECK (mempool_count >= 0),
    fee_zat bigint,
    conv_actions integer CHECK (conv_actions >= 1),
    kind text NOT NULL CHECK (kind IN ('transparent', 'mixed', 'fullyShielded')),
    computed_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status = 'measured') = (wait_ms IS NOT NULL))
);
COMMENT ON TABLE public.transaction_waits IS
  'Non-coinbase transactions of covered canonical blocks. measured: live arrival before the block; unseen: no live receipt before the block; censored: only a snapshot receipt (arrived while not watching); inconsistent: arrival tip at or above the block height.';
CREATE INDEX IF NOT EXISTS transaction_waits_seen_idx ON public.transaction_waits (block_seen_at);
CREATE INDEX IF NOT EXISTS transaction_waits_height_idx ON public.transaction_waits (block_height);

REVOKE ALL ON public.mempool_observer_sessions, public.mempool_receipts,
  public.confirmation_wait_blocks, public.transaction_waits FROM PUBLIC;

DO $$
DECLARE r record;
BEGIN
  -- Readers of `blocks` may read everything; writers of `blocks` (indexer,
  -- analytics jobs) maintain the derived tables.
  FOR r IN SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'blocks' AND grantee <> 'PUBLIC'
  LOOP
    IF r.grantee LIKE 'zecblock\_capture\_ext\_%' THEN
      CONTINUE;
    END IF;
    IF has_table_privilege(r.grantee, 'public.blocks', 'SELECT') THEN
      EXECUTE format('GRANT SELECT ON public.mempool_observer_sessions, public.mempool_receipts, public.confirmation_wait_blocks, public.transaction_waits TO %I', r.grantee);
    END IF;
    IF has_table_privilege(r.grantee, 'public.blocks', 'INSERT') OR has_table_privilege(r.grantee, 'public.blocks', 'UPDATE') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.confirmation_wait_blocks, public.transaction_waits TO %I', r.grantee);
      EXECUTE format('GRANT DELETE ON public.mempool_receipts, public.mempool_observer_sessions TO %I', r.grantee);
    END IF;
  END LOOP;
  -- Capture roles of observers ZecBlock operates record mempool data.
  -- Partner roles (zecblock_capture_ext_*) are excluded on purpose.
  FOR r IN SELECT rolname FROM pg_roles
    WHERE rolname LIKE 'zecblock\_capture%' AND rolname NOT LIKE 'zecblock\_capture\_ext\_%'
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.mempool_observer_sessions, public.mempool_receipts TO %I', r.rolname);
  END LOOP;
END $$;

-- Guard: no partner role may hold any privilege on these tables, whether
-- granted directly, by default ACLs or through role membership.
DO $$
DECLARE r record; t text;
BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname LIKE 'zecblock\_capture\_ext\_%' LOOP
    FOREACH t IN ARRAY ARRAY['public.mempool_observer_sessions', 'public.mempool_receipts',
                             'public.confirmation_wait_blocks', 'public.transaction_waits'] LOOP
      IF has_table_privilege(r.rolname, t, 'SELECT, INSERT, UPDATE, DELETE') THEN
        RAISE EXCEPTION 'partner role % has privileges on %', r.rolname, t;
      END IF;
    END LOOP;
  END LOOP;
END $$;
COMMIT;
