-- networks: mainnet
-- Keep one collector snapshot's gossip receipts in its own row instead of one
-- topology_gossip_edges row each. A snapshot is replaced as a whole every few
-- minutes and is never read after ten, so single rows only added write-ahead log.
--
-- receipts: array of { advertiser_ip, advertised_ip, observed_at,
-- advertiser_handshake_at, advertiser_chain_verified_at, chain_block_hash,
-- chain_proof }. Private like the table it replaces: these addresses must never
-- enter public JSON. NULL means the snapshot's receipts are in topology_gossip_edges.
--
-- Adding a nullable column without a default is metadata-only. Writers and
-- readers use it as soon as it exists. No-op where migration 039 is absent.

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
ALTER TABLE IF EXISTS topology_gossip_snapshots ADD COLUMN IF NOT EXISTS receipts jsonb
  CHECK (receipts IS NULL OR jsonb_typeof(receipts) = 'array');
COMMIT;
