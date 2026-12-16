#!/usr/bin/env node
/**
 * Quantum-exposure daily snapshot (migration 062)
 *
 * Computes the exposed transparent balance at the current tip (same set and
 * breakdown as /api/quantum/exposure) and upserts the current UTC day's row
 * of quantum_exposure_daily. Run it more than once a day: each run replaces
 * the day's row, so a completed day keeps its last snapshot.
 *
 *   node snapshot-quantum-exposure.js
 *
 * Cron (hourly on each network's primary after migration 062):
 *   17 * * * * cd /root/cipherscan/server/jobs && node snapshot-quantum-exposure.js >> /var/log/snapshot-quantum-exposure.log 2>&1
 */

const { log, loadEnv, withAdvisoryLock } = require('../lib/job-utils');
loadEnv(__dirname);

const { getPool } = require('../lib/db-pool');
const { snapshotExposure } = require('../lib/quantum-exposure-snapshot');

const pool = getPool({ max: 2 });
const LOCK_ID = 839331;

async function main() {
  const start = Date.now();
  const client = await pool.connect();
  try {
    await withAdvisoryLock(client, LOCK_ID, async (c) => {
      const r = await snapshotExposure(c);
      log(`Quantum exposure: ${r.day} at ${r.height}, ${r.exposedZat} zat exposed, ${Date.now() - start}ms`);
    });
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => {
  log(`Quantum exposure snapshot failed: ${e.message}`);
  process.exit(1);
});
