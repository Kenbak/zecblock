#!/usr/bin/env node
/**
 * Update Privacy Stats & Trends
 *
 * This job replaces the privacy stats updates that were previously
 * handled inline by the Node.js indexer (updatePoolSizesFromZebra,
 * updateTransactionCounts, updatePrivacyTrendsDaily).
 *
 * Since cipherscan-rust handles block indexing, this job runs on cron
 * to keep privacy_stats and privacy_trends_daily up to date.
 *
 * Cron (every 5 minutes; pool balances on /pools follow this snapshot):
 *   2-59/5 * * * * flock -n /run/cipherscan-privacy-stats.lock bash -lc 'cd /root/cipherscan/server/jobs && node update-privacy-stats.js' >> /var/log/cipherscan/privacy-stats.log 2>&1
 */

const { log, loadEnv } = require('../lib/job-utils');
const { getPool, getReadPool, getCurrentReadPool } = require('../lib/db-pool');
const { callZebraRPC } = require('../lib/zebra-rpc');
const { SHIELDED, addDays, readActivity, repairTrendCounts } = require('../lib/transaction-activity');

loadEnv(__dirname);

const ZEBRA_RPC_URL = process.env.ZEBRA_RPC_URL || 'http://127.0.0.1:8232';

const { calculatePrivacyScore, fetchPrivacyScoreInputs } = require('../lib/privacy-score');

const pool = getPool({ max: 3 });
const replicaPool = getReadPool({ max: 3 });
// main() moves reads to the primary when the replica is behind.
let readPool = replicaPool;

const POOL_DROP_THRESHOLD = 0.8;

function assertZebraSynced(blockchainInfo) {
  const progress = Number(blockchainInfo.verificationprogress ?? 0);
  const blocks = Number(blockchainInfo.blocks ?? 0);
  const headers = Number(blockchainInfo.headers ?? 0);
  if (progress < 0.99) {
    throw new Error(
      `Zebra not fully synced (verificationprogress=${progress.toFixed(4)} at ${ZEBRA_RPC_URL})`,
    );
  }
  if (headers > 0 && blocks < headers - 2) {
    throw new Error(
      `Zebra behind chain tip (blocks=${blocks}, headers=${headers} at ${ZEBRA_RPC_URL})`,
    );
  }
}

async function validatePoolSizesAgainstPriorDay(pools) {
  const today = new Date().toISOString().split('T')[0];
  const prev = await readPool.query(
    `SELECT pool_size, chain_supply FROM privacy_trends_daily
     WHERE date < $1::date AND pool_size > 0 ORDER BY date DESC LIMIT 1`,
    [today],
  );
  if (prev.rows.length === 0) return;

  const prevPool = Number(prev.rows[0].pool_size) || 0;
  const prevSupply = Number(prev.rows[0].chain_supply) || 0;
  if (prevPool > 0 && pools.shieldedPoolSize < prevPool * POOL_DROP_THRESHOLD) {
    throw new Error(
      `Shielded pool dropped >20% (${pools.shieldedPoolSize} vs ${prevPool}); refusing to overwrite stats`,
    );
  }
  if (prevSupply > 0 && pools.chainSupply < prevSupply * POOL_DROP_THRESHOLD) {
    throw new Error(
      `Chain supply dropped >20% (${pools.chainSupply} vs ${prevSupply}); refusing to overwrite stats`,
    );
  }
}

async function updatePoolSizes() {
  log(`Fetching pool sizes from Zebra RPC (${ZEBRA_RPC_URL})...`);
  const blockchainInfo = await callZebraRPC('getblockchaininfo');

  if (!blockchainInfo || !blockchainInfo.valuePools) {
    throw new Error('Could not get valuePools from Zebra');
  }

  assertZebraSynced(blockchainInfo);

  let transparentPool = 0, sproutPool = 0, saplingPool = 0, orchardPool = 0, ironwoodPool = 0, chainSupply = 0;

  for (const p of blockchainInfo.valuePools) {
    const val = parseInt(p.chainValueZat) || 0;
    if (p.id === 'transparent') transparentPool = val;
    else if (p.id === 'sprout') sproutPool = val;
    else if (p.id === 'sapling') saplingPool = val;
    else if (p.id === 'orchard') orchardPool = val;
    else if (p.id === 'ironwood') ironwoodPool = val;
  }

  const shieldedPoolSize = sproutPool + saplingPool + orchardPool + ironwoodPool;
  if (blockchainInfo.chainSupply) chainSupply = parseInt(blockchainInfo.chainSupply.chainValueZat) || 0;

  log(`  Shielded: ${(shieldedPoolSize / 1e8).toFixed(2)} ZEC | Chain: ${(chainSupply / 1e8).toFixed(2)} ZEC`);

  return { shieldedPoolSize, sproutPool, saplingPool, orchardPool, ironwoodPool, transparentPool, chainSupply, latestBlock: blockchainInfo.blocks || 0 };
}

async function updateTransactionCounts() {
  log('Updating transaction counts...');

  const txCounts = (await readPool.query(`
    SELECT
      COUNT(*) as total_transactions,
      COUNT(*) FILTER (WHERE is_coinbase) as coinbase_count,
      COUNT(*) FILTER (WHERE NOT is_coinbase AND ${SHIELDED}) as shielded_count,
      COUNT(*) FILTER (WHERE NOT is_coinbase AND NOT ${SHIELDED}) as transparent_count,
      MAX(block_height) as latest_block
    FROM transactions WHERE block_height > 0
  `)).rows[0];

  const shieldedTypes = (await readPool.query(`
    SELECT
      COUNT(*) FILTER (WHERE ${SHIELDED} AND vin_count > 0 AND vout_count > 0) as mixed_count,
      COUNT(*) FILTER (WHERE ${SHIELDED} AND vin_count = 0 AND vout_count = 0) as fully_shielded_count
    FROM transactions WHERE block_height > 0 AND ${SHIELDED} AND NOT is_coinbase
  `)).rows[0];

  const blockCount = (await readPool.query('SELECT COUNT(*) as total_blocks FROM blocks')).rows[0];

  const totalTx = parseInt(txCounts.total_transactions) || 0;
  const shieldedTx = parseInt(txCounts.shielded_count) || 0;
  const transparentTx = parseInt(txCounts.transparent_count) || 0;
  const coinbaseTx = parseInt(txCounts.coinbase_count) || 0;
  const mixedTx = parseInt(shieldedTypes.mixed_count) || 0;
  const fullyShieldedTx = parseInt(shieldedTypes.fully_shielded_count) || 0;
  const totalBlocks = parseInt(blockCount.total_blocks) || 0;
  const nonCoinbaseTx = shieldedTx + transparentTx;
  const shieldedPercentage = nonCoinbaseTx > 0 ? (shieldedTx / nonCoinbaseTx) * 100 : 0;

  const avgPerDay = (await readPool.query(`
    SELECT COUNT(*) FILTER (WHERE NOT is_coinbase AND ${SHIELDED}) / 30.0 as avg
    FROM transactions WHERE block_height > 0 AND block_time >= EXTRACT(EPOCH FROM NOW() - INTERVAL '30 days')
  `)).rows[0];

  const trend = (await readPool.query(`
    SELECT
      COUNT(*) FILTER (WHERE NOT is_coinbase AND ${SHIELDED} AND block_time >= EXTRACT(EPOCH FROM NOW() - INTERVAL '7 days')) as recent,
      COUNT(*) FILTER (WHERE NOT is_coinbase AND ${SHIELDED} AND block_time >= EXTRACT(EPOCH FROM NOW() - INTERVAL '14 days') AND block_time < EXTRACT(EPOCH FROM NOW() - INTERVAL '7 days')) as previous
    FROM transactions WHERE block_height > 0
  `)).rows[0];

  let adoptionTrend = 'stable';
  const recent = parseInt(trend.recent) || 0;
  const previous = parseInt(trend.previous) || 0;
  if (previous > 0) {
    const change = ((recent - previous) / previous) * 100;
    if (change > 10) adoptionTrend = 'growing';
    else if (change < -10) adoptionTrend = 'declining';
  }

  log(`  ${shieldedTx.toLocaleString()} shielded / ${nonCoinbaseTx.toLocaleString()} non-coinbase (${shieldedPercentage.toFixed(1)}%) | Trend: ${adoptionTrend}`);

  return {
    totalBlocks, totalTx, shieldedTx, transparentTx, coinbaseTx,
    mixedTx, fullyShieldedTx, shieldedPercentage,
    avgShieldedPerDay: parseFloat(avgPerDay.avg) || 0,
    adoptionTrend, latestBlock: parseInt(txCounts.latest_block) || 0,
  };
}

async function computeNetworkPrivacyScore(pools) {
  // Read-only 30d/90d aggregate scan (transactions + turnstile_daily) —
  // offload to the replica like the rest of this job's reads.
  const rolling = await fetchPrivacyScoreInputs(readPool);
  const supplyShieldedPercent = pools.chainSupply > 0
    ? (pools.shieldedPoolSize / pools.chainSupply) * 100
    : 0;
  return calculatePrivacyScore({ ...rolling, supplyShieldedPercent });
}

async function updatePrivacyStats(pools, txStats) {
  log('Updating privacy_stats table...');

  const scoreResult = await computeNetworkPrivacyScore(pools);
  const privacyScore = scoreResult.total;
  const scoreBreakdown = JSON.stringify(scoreResult.breakdown);

  const existing = await readPool.query('SELECT id FROM privacy_stats ORDER BY updated_at DESC LIMIT 1');

  if (existing.rows.length > 0) {
    try {
      await pool.query(`
        UPDATE privacy_stats SET
          shielded_pool_size = $1, sprout_pool_size = $2, sapling_pool_size = $3,
          orchard_pool_size = $4, transparent_pool_size = $5, chain_supply = $6,
          total_blocks = $7, total_transactions = $8, shielded_tx = $9,
          transparent_tx = $10, coinbase_tx = $11, mixed_tx = $12,
          fully_shielded_tx = $13, shielded_percentage = $14,
          avg_shielded_per_day = $15, adoption_trend = $16,
          last_block_scanned = $17, privacy_score = $19,
          ironwood_pool_size = $20, privacy_score_breakdown = $21::jsonb,
          updated_at = NOW()
        WHERE id = $18
      `, [
        pools.shieldedPoolSize, pools.sproutPool, pools.saplingPool,
        pools.orchardPool, pools.transparentPool, pools.chainSupply,
        txStats.totalBlocks, txStats.totalTx, txStats.shieldedTx,
        txStats.transparentTx, txStats.coinbaseTx, txStats.mixedTx,
        txStats.fullyShieldedTx, txStats.shieldedPercentage,
        txStats.avgShieldedPerDay, txStats.adoptionTrend,
        txStats.latestBlock, existing.rows[0].id, privacyScore,
        pools.ironwoodPool, scoreBreakdown,
      ]);
    } catch (err) {
      if (!err.message?.includes('privacy_score_breakdown')) throw err;
      await pool.query(`
        UPDATE privacy_stats SET
          shielded_pool_size = $1, sprout_pool_size = $2, sapling_pool_size = $3,
          orchard_pool_size = $4, transparent_pool_size = $5, chain_supply = $6,
          total_blocks = $7, total_transactions = $8, shielded_tx = $9,
          transparent_tx = $10, coinbase_tx = $11, mixed_tx = $12,
          fully_shielded_tx = $13, shielded_percentage = $14,
          avg_shielded_per_day = $15, adoption_trend = $16,
          last_block_scanned = $17, privacy_score = $19,
          ironwood_pool_size = $20, updated_at = NOW()
        WHERE id = $18
      `, [
        pools.shieldedPoolSize, pools.sproutPool, pools.saplingPool,
        pools.orchardPool, pools.transparentPool, pools.chainSupply,
        txStats.totalBlocks, txStats.totalTx, txStats.shieldedTx,
        txStats.transparentTx, txStats.coinbaseTx, txStats.mixedTx,
        txStats.fullyShieldedTx, txStats.shieldedPercentage,
        txStats.avgShieldedPerDay, txStats.adoptionTrend,
        txStats.latestBlock, existing.rows[0].id, privacyScore,
        pools.ironwoodPool,
      ]);
    }
  } else {
    await pool.query(`
      INSERT INTO privacy_stats (
        shielded_pool_size, sprout_pool_size, sapling_pool_size,
        orchard_pool_size, ironwood_pool_size, transparent_pool_size, chain_supply,
        total_blocks, total_transactions, shielded_tx, transparent_tx,
        coinbase_tx, mixed_tx, fully_shielded_tx, shielded_percentage,
        privacy_score, avg_shielded_per_day, adoption_trend,
        last_block_scanned, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$19,$16,$17,$18,NOW())
    `, [
      pools.shieldedPoolSize, pools.sproutPool, pools.saplingPool,
      pools.orchardPool, pools.ironwoodPool, pools.transparentPool, pools.chainSupply,
      txStats.totalBlocks, txStats.totalTx, txStats.shieldedTx,
      txStats.transparentTx, txStats.coinbaseTx, txStats.mixedTx,
      txStats.fullyShieldedTx, txStats.shieldedPercentage,
      txStats.avgShieldedPerDay, txStats.adoptionTrend, txStats.latestBlock,
      privacyScore,
    ]);
  }

  log('  privacy_stats updated');
}

async function updatePrivacyTrendsDaily(pools) {
  log('Updating privacy_trends_daily...');

  const today = new Date().toISOString().split('T')[0];
  const existing = await readPool.query('SELECT id FROM privacy_trends_daily WHERE date = $1', [today]);

  // Reconcile a rolling week too: midnight completion, delayed indexing and
  // recent reorgs can change a previously observed day. Today remains partial.
  const activity = await readActivity(readPool, addDays(today, -7), addDays(today, 1));
  const updated = await repairTrendCounts(pool, activity.days.slice(0, -1));
  if (updated !== 7) log(`  Historical snapshot gaps: repaired ${updated}/7 days; missing pool observations were not invented`);
  const dayStats = activity.days.at(-1);
  const shieldedCount = dayStats.shielded;
  const transparentCount = dayStats.transparent;
  const totalCount = shieldedCount + transparentCount;
  const shieldedPercentage = totalCount > 0 ? (shieldedCount / totalCount) * 100 : 0;

  const scoreResult = await computeNetworkPrivacyScore(pools);
  const privacyScore = scoreResult.total;

  if (existing.rows.length > 0) {
    try {
      await pool.query(`
        UPDATE privacy_trends_daily SET
          shielded_count = $2, transparent_count = $3, shielded_percentage = $4,
          pool_size = $5, privacy_score = $6,
          sprout_pool_size = $7, sapling_pool_size = $8, orchard_pool_size = $9,
          ironwood_pool_size = $10, transparent_pool_size = $11, chain_supply = $12,
          created_at = NOW()
        WHERE date = $1
      `, [today, shieldedCount, transparentCount, shieldedPercentage, pools.shieldedPoolSize, privacyScore,
        pools.sproutPool, pools.saplingPool, pools.orchardPool, pools.ironwoodPool, pools.transparentPool, pools.chainSupply]);
    } catch {
      await pool.query(`
        UPDATE privacy_trends_daily SET
          shielded_count = $2, transparent_count = $3, shielded_percentage = $4,
          pool_size = $5, privacy_score = $6, created_at = NOW()
        WHERE date = $1
      `, [today, shieldedCount, transparentCount, shieldedPercentage, pools.shieldedPoolSize, privacyScore]);
    }
  } else {
    try {
      await pool.query(`
        INSERT INTO privacy_trends_daily (
          date, shielded_count, transparent_count, shielded_percentage, pool_size, privacy_score,
          sprout_pool_size, sapling_pool_size, orchard_pool_size, ironwood_pool_size, transparent_pool_size, chain_supply, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
      `, [today, shieldedCount, transparentCount, shieldedPercentage, pools.shieldedPoolSize, privacyScore,
        pools.sproutPool, pools.saplingPool, pools.orchardPool, pools.ironwoodPool, pools.transparentPool, pools.chainSupply]);
    } catch {
      await pool.query(`
        INSERT INTO privacy_trends_daily (date, shielded_count, transparent_count, shielded_percentage, pool_size, privacy_score, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, NOW())
      `, [today, shieldedCount, transparentCount, shieldedPercentage, pools.shieldedPoolSize, privacyScore]);
    }
  }

  log(`  ${today}: ${shieldedPercentage.toFixed(1)}% shielded | Score: ${privacyScore}`);
}

async function main() {
  const start = Date.now();
  log('=== Privacy Stats Update ===');

  try {
    readPool = await getCurrentReadPool({ max: 3 });
    await pool.query('SELECT 1');
    const pools = await updatePoolSizes();
    await validatePoolSizesAgainstPriorDay(pools);
    const txStats = await updateTransactionCounts();
    await updatePrivacyStats(pools, txStats);
    // Daily trends are keyed by the block's UTC calendar day and require a
    // tip less than 30 minutes old. Regtest devnets (pqnet) carry genesis-era
    // timestamps, so that check can never pass there; skip the step instead
    // of failing the whole job. Mainnet and testnet keep the strict check.
    if (process.env.NETWORK === 'regtest') {
      log('Skipping privacy_trends_daily: regtest block timestamps are not calendar dates');
    } else {
      await updatePrivacyTrendsDaily(pools);
    }

    // Refresh pool analytics materialized views (if they exist)
    try {
      await pool.query('REFRESH MATERIALIZED VIEW CONCURRENTLY flow_daily');
      log('  Refreshed flow_daily');
    } catch (e) {
      if (!e.message.includes('does not exist')) log(`  flow_daily refresh skipped: ${e.message}`);
    }
    // turnstile_daily is now maintained by refresh-turnstile.js (incremental job)

    log(`=== Done in ${((Date.now() - start) / 1000).toFixed(1)}s ===`);
  } catch (err) {
    log(`ERROR: ${err.message}`);
    console.error(err);
    process.exit(1);
  } finally {
    await pool.end();
    if (replicaPool !== pool) await replicaPool.end();
  }
}

main();
