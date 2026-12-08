#!/usr/bin/env node
/**
 * Post-quantum (Bonsai, NU8) flow summary refresh (migration 057)
 *
 * Classifies each canonical block once and stores its Bonsai flows and
 * per-block Bonsai stats for /api/quantum/stats. Each run summarises every
 * canonical block not summarised yet, from 100 blocks below the summarised
 * tip (so reorged blocks are replaced) through the tip. Before the first
 * Bonsai coin a run only checks that none exists yet; then the summary (or,
 * after a classifier version change, a new one) starts 100 blocks below the
 * first Bonsai coin. Store and classifier:
 * server/lib/post-quantum-flow-summary.js.
 *
 *   node refresh-post-quantum-flows.js [--max-blocks=N]   (default 20000 per run)
 *
 * Cron (every 2 minutes on each network's primary after migration 057):
 *   *\/2 * * * * cd /root/cipherscan/server/jobs && node refresh-post-quantum-flows.js >> /var/log/refresh-post-quantum-flows.log 2>&1
 */

const { log, loadEnv, withAdvisoryLock } = require('../lib/job-utils');
loadEnv(__dirname);

const { getPool } = require('../lib/db-pool');
const store = require('../lib/post-quantum-flow-summary');

const pool = getPool({ max: 1 });
const LOCK_ID = 839330;

function maxBlocksArg() {
  const raw = process.argv.find((a) => a.startsWith('--max-blocks='))?.split('=')[1];
  if (raw == null) return undefined;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('--max-blocks must be a positive integer');
  return n;
}

async function main() {
  const start = Date.now();
  const maxBlocks = maxBlocksArg();
  const client = await pool.connect();
  try {
    await withAdvisoryLock(client, LOCK_ID, async (c) => {
      const r = await store.refresh(c, { log, maxBlocks });
      log(`Post-quantum flows: ${r.blocks} blocks (${r.bonsaiTxs} Bonsai txs) summarised, through ${r.throughHeight ?? '-'}, ${Date.now() - start}ms`);
    });
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => {
  log(`Post-quantum flows refresh failed: ${e.message}`);
  process.exit(1);
});
