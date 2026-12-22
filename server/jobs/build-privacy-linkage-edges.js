#!/usr/bin/env node

const { loadEnv } = require('../lib/job-utils');
const { getPool, getReadPool } = require('../lib/db-pool');

loadEnv(__dirname);

const {
  computePrivacyLinkageEdges,
} = require('../api/privacy-linkage');
const { publishPrivacyLinkageEdges } = require('../lib/linkage-store');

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
// computePrivacyLinkageEdges() only ever SELECTs; the write pool is reserved
// for publishPrivacyLinkageEdges() and the cleanup call below. Clearly
// separable because the compute/write phases already call different
// exported functions with the pool passed in as a parameter.
const readPool = getReadPool({ max: 2, idleTimeoutMillis: 10000 });

async function main() {
  const startedAt = Date.now();
  console.log('═'.repeat(60));
  console.log('PRIVACY LINKAGE EDGE BUILDER');
  console.log(`Period: ${CONFIG.period} days`);
  console.log(`Dry run: ${CONFIG.dryRun}`);
  console.log('═'.repeat(60));

  try {
    const { edges, since, chance } = await computePrivacyLinkageEdges(readPool, { timeWindowDays: CONFIG.period });

    console.log(`Detected ${edges.length} linkage edges`);
    // The same scorer on time-reversed flows finds only coincidences.
    const share = chance.links ? (100 * chance.impossible) / chance.links : 0;
    console.log(`Coincidence check: ${chance.impossible} impossible against ${chance.links} real links (${share.toFixed(1)}%)`);
    if (share > 5) console.warn('WARNING: coincidence rate above 5%, refit PUBLISH_SCORE with measure-privacy-linkage.js');

    if (!CONFIG.dryRun) {
      const { retired } = await publishPrivacyLinkageEdges(pool, edges, since);
      console.log(`Retired: ${retired}`);
      const cleanupResult = await pool.query('SELECT cleanup_expired_privacy_linkage() AS deleted');
      console.log(`Expired rows removed: ${cleanupResult.rows[0]?.deleted || 0}`);
    }

    console.log(`Elapsed: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
    console.log('═'.repeat(60));
  } finally {
    await pool.end();
    if (readPool !== pool) await readPool.end();
  }
}

main().catch((error) => {
  console.error('Failed to build privacy linkage edges:', error);
  process.exit(1);
});
