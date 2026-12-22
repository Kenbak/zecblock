#!/usr/bin/env node

const { loadEnv } = require('../lib/job-utils');
const { getPool, getReadPool } = require('../lib/db-pool');

loadEnv(__dirname);

const {
  computePrivacyBatchClusters,
} = require('../api/privacy-linkage');
const { publishPrivacyBatchClusters } = require('../lib/linkage-store');

const args = process.argv.slice(2).reduce((acc, arg) => {
  const [key, value] = arg.replace('--', '').split('=');
  acc[key] = value === undefined ? true : value;
  return acc;
}, {});

const CONFIG = {
  period: parseInt(args.period, 10) || 90,
  dryRun: args['dry-run'] === true,
};

const pool = getPool({ max: 2, idleTimeoutMillis: 10000 });
// computePrivacyBatchClusters() only ever SELECTs; the write pool is
// reserved for the publish call and the cleanup query below. Clearly
// separable because the compute/write phases already call different
// exported functions with the pool passed in as a parameter.
const readPool = getReadPool({ max: 2, idleTimeoutMillis: 10000 });

async function main() {
  const startedAt = Date.now();
  console.log('═'.repeat(60));
  console.log('PRIVACY BATCH CLUSTER BUILDER');
  console.log(`Period: ${CONFIG.period} days`);
  console.log(`Dry run: ${CONFIG.dryRun}`);
  console.log('═'.repeat(60));

  try {
    const { clusters, since, chance } = await computePrivacyBatchClusters(readPool, {
      timeWindowDays: CONFIG.period,
    });

    console.log(`Detected ${clusters.length} batch clusters`);
    const rate = chance.bursts > 0 ? chance.expected / chance.bursts : 0;
    console.log(`Coincidence check: ${chance.expected.toFixed(1)} expected by chance of ${chance.bursts} (${(100 * rate).toFixed(1)}%)`);
    if (rate > 0.05) console.warn('WARNING: more than 5% of withdrawal bursts would appear by chance');

    if (!CONFIG.dryRun) {
      const { retired } = await publishPrivacyBatchClusters(pool, clusters, since);
      console.log(`Retired: ${retired}`);
      const cleanupResult = await pool.query('SELECT cleanup_expired_privacy_linkage() AS deleted');
      console.log(`Expired rows removed: ${cleanupResult.rows[0]?.deleted || 0}`);
    }

    const totalZec = clusters.reduce((sum, cluster) => sum + cluster.totalAmountZat / 100000000, 0);

    for (const cluster of clusters.slice(0, 10)) {
      console.log(
        `[${cluster.warningLevel}] ${cluster.confidenceScore}/100 ${cluster.memberCount}x ${(cluster.representativeAmountZat / 100000000).toFixed(4)} ZEC`
      );
    }

    console.log(`Total ZEC flagged: ${totalZec.toLocaleString()}`);
    console.log(`Elapsed: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
    console.log('═'.repeat(60));
  } finally {
    await pool.end();
    if (readPool !== pool) await readPool.end();
  }
}

main().catch((error) => {
  console.error('Failed to build privacy batch clusters:', error);
  process.exit(1);
});
