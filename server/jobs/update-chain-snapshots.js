#!/usr/bin/env node
/**
 * Hourly chain snapshot — blockchain size + pool sizes for network charts.
 *
 * Cron:
 *   0 * * * * cd /root/cipherscan/server/jobs && node update-chain-snapshots.js >> /var/log/chain-snapshots.log 2>&1
 */

const { supplyZat } = require('../api/lib/network-issuance');
const { log, loadEnv } = require('../lib/job-utils');
const { getPool, getReadPool } = require('../lib/db-pool');
const { callZebraRPC } = require('../lib/zebra-rpc');
const { POOL_IDS } = require('../lib/pools');

loadEnv(__dirname);

const ZEBRA_RPC_URL = process.env.ZEBRA_RPC_URL || 'http://127.0.0.1:8232';

const pool = getPool({ max: 3 });
// The sanity-check read below (the last day's chain sizes) is a standalone
// lookup against history that happens before this run's own INSERT — safe
// to offload. The INSERT and retention DELETE stay on the primary.
const readPool = getReadPool({ max: 3 });

const RETENTION_DAYS = 400;
const BASELINE_HOURS = 24;

/**
 * Whether a disk-size reading is close enough to the last day's median to record.
 * A single outlier (a node upgrade briefly held two copies of its state) must not
 * become the baseline, and a real, lasting change must be accepted eventually:
 * the baseline only covers the last BASELINE_HOURS, so with no reading recorded
 * in that time there is nothing to compare with and recording resumes.
 */
function plausibleChainSize(size, recentSizes) {
  if (!Number.isSafeInteger(size) || size <= 0) return false;
  const sizes = recentSizes.map(Number).filter(n => Number.isSafeInteger(n) && n > 0).sort((a, b) => a - b);
  if (!sizes.length) return true;
  const median = sizes[Math.floor((sizes.length - 1) / 2)];
  return size >= median * 0.9 && size <= median * 1.1;
}

async function main() {
  log('=== Chain Snapshot ===');
  await pool.query('SELECT 1');

  log(`Zebra RPC: ${ZEBRA_RPC_URL}`);
  const info = await callZebraRPC('getblockchaininfo');
  if (!info?.valuePools) throw new Error('Missing valuePools from getblockchaininfo');

  const progress = Number(info.verificationprogress ?? 0);
  const blocks = Number(info.blocks ?? 0);
  const headers = Number(info.headers ?? 0);
  if (progress < 0.99 || (headers > 0 && blocks < headers - 2)) {
    throw new Error(
      `Zebra not fully synced (progress=${progress}, blocks=${blocks}, headers=${headers})`,
    );
  }

  const pools = {};
  for (const p of info.valuePools) {
    pools[p.id] = supplyZat(p.chainValueZat);
    if (pools[p.id] === null) throw new Error('Invalid authoritative pool balance');
  }

  const chainSupply = supplyZat(info.chainSupply?.chainValueZat);
  if (chainSupply === null || chainSupply === 0) throw new Error('Authoritative chain supply unavailable');
  for (const id of [...POOL_IDS, 'transparent']) {
    if (pools[id] == null) throw new Error('Required pool balance unavailable');
  }
  const blockHeight = parseInt(info.blocks, 10) || 0;
  const chainSize = parseInt(info.size_on_disk, 10) || 0;

  // Skip a reading far from the recent ones (node resyncing or mid-upgrade).
  const recent = await readPool.query(
    `SELECT chain_size_bytes FROM chain_snapshots
     WHERE snapshot_time >= NOW() - INTERVAL '${BASELINE_HOURS} hours'`
  );
  if (!plausibleChainSize(chainSize, recent.rows.map(row => row.chain_size_bytes))) {
    log(`⚠️ [CHAIN-SNAPSHOT] Skipping — size ${chainSize} is more than 10% from the last ${BASELINE_HOURS}h median.`);
    return;
  }

  await pool.query(
    `INSERT INTO chain_snapshots (
      block_height, chain_size_bytes, chain_supply_zat,
      sprout_zat, sapling_zat, orchard_zat, ironwood_zat, transparent_zat
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      blockHeight,
      chainSize,
      chainSupply,
      pools.sprout || 0,
      pools.sapling || 0,
      pools.orchard || 0,
      pools.ironwood || 0,
      pools.transparent || 0,
    ]
  );

  const deleted = await pool.query(
    `DELETE FROM chain_snapshots WHERE snapshot_time < NOW() - INTERVAL '${RETENTION_DAYS} days'`
  );

  log(`  Block ${blockHeight} | Size ${(chainSize / 1e9).toFixed(2)} GB | Supply ${(chainSupply / 1e8).toFixed(2)} ZEC`);
  log(`  Pruned ${deleted.rowCount || 0} old snapshots`);
  log('=== Done ===');
}

if (require.main === module) {
  main()
    .catch((err) => {
      log(`ERROR: ${err.message}`);
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => Promise.all([pool.end(), readPool !== pool ? readPool.end() : null]));
}

module.exports = { plausibleChainSize };
