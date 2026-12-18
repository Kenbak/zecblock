#!/usr/bin/env node
/**
 * Confirmation waits (migration 063)
 *
 * Pairs mempool arrivals recorded by our own observers (Rust `mempool-record`)
 * with the time the same observers received each canonical block, and writes
 * confirmation_wait_blocks / transaction_waits. Recomputes the last 100 blocks
 * on every run so reorgs replace stale rows; prunes raw receipts after 90 days.
 *
 *   node server/jobs/compute-confirmation-waits.js
 *
 * systemd: server/deploy/zecblock-confirmation-waits.{service,timer} (every minute).
 */

const { log, loadEnv, withAdvisoryLock } = require('../lib/job-utils');
loadEnv(__dirname);

const { getPool } = require('../lib/db-pool');
const { computeConfirmationWaits, pruneReceipts } = require('../lib/confirmation-waits-compute');

const LOCK_ID = 839340;
const NETWORK = (process.env.ZCASH_NETWORK || process.env.NETWORK || 'mainnet').toLowerCase();
const pool = getPool({ max: 2, statement_timeout: 60_000, query_timeout: 60_000 });

async function main() {
  if (!['mainnet', 'testnet'].includes(NETWORK)) {
    log(`Confirmation waits: network ${NETWORK} not supported, skipping`);
    return;
  }
  const start = Date.now();
  const client = await pool.connect();
  try {
    await withAdvisoryLock(client, LOCK_ID, async (c) => {
      const r = await computeConfirmationWaits(c, { network: NETWORK });
      const range = r.range ? `${r.range.from}-${r.range.to}` : 'none';
      let pruned = '';
      if (new Date().getUTCMinutes() === 7) {
        const p = await pruneReceipts(c, { network: NETWORK });
        pruned = `, pruned ${p.receipts} receipts/${p.sessions} sessions`;
      }
      log(`Confirmation waits: ${r.blocks} blocks (${r.covered ?? 0} covered), ${r.transactions} tx, heights ${range}${pruned}, ${Date.now() - start}ms`);
    });
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => {
  log(`Confirmation waits failed: ${e.message}`);
  process.exit(1);
});
