const { parseBlockFilters, filteredBlocks, SoftwareQueryError } = require('../lib/mining-software');
const { isPqAddress } = require('../lib/zcash-address');
/**
 * Block Routes
 * /health, /health/deep, /api/info, /api/blocks, /api/block/:height
 */

const express = require('express');
const { networkName } = require('../lib/network-features');
const { firstSeenSql } = require('../lib/first-seen');
const { observerCountSql } = require('../lib/orphan-race');
const router = express.Router();
const { getPoolName, getPoolInfo } = require('../mining-pools');
const { decodeCoinbaseText } = require('../coinbase-data');
const { applyListCacheHeaders, createListCache } = require('../list-cache');
const { parseSafeListPagination, offsetExceededError } = require('../lib/pagination');
const { logSafeError } = require('../lib/safe-log');
const { parseIdQuery, searchIdPrefix } = require('../lib/id-prefix-search');
const { readAllocationHealth } = require('../lib/subsidy-allocation-health');
const { readIndexerFreshness } = require('../lib/indexer-freshness');

const disabledListCache = createListCache({ enabled: false });

// /api/blocks is the legacy offset-paginated endpoint (see below). Blocks is
// a multi-million-row, ever-growing table ordered by height, so an
// unbounded OFFSET would force Postgres to walk and discard everything
// before it. /api/blocks/list (cursor-based, keyed off height) is the
// intended path for deep pagination and never has this problem.
const MAX_BLOCKS_OFFSET = 100_000;

function isCanonicalIntegerQuery(value) {
  if (value === undefined) return true;
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return false;
  return Number.isSafeInteger(Number.parseInt(value, 10));
}

function isKnownDirection(value) {
  return value === undefined || value === 'next' || value === 'prev';
}

let pool;
let redisClient;
let callZebraRPC;
let listCache;
let chainTip;

router.use((req, res, next) => {
  pool = req.app.locals.pool;
  redisClient = req.app.locals.redisClient;
  callZebraRPC = req.app.locals.callZebraRPC;
  listCache = req.app.locals.listCache || disabledListCache;
  chainTip = req.app.locals.chainTip || { height: 0, hash: '' };
  next();
});

const CROSSLINK_CACHE_KEY = 'crosslink:stats';

let hasStakingColumns = null;
async function checkStakingColumns(db) {
  if (hasStakingColumns !== null) return hasStakingColumns;
  try {
    const result = await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'transactions' AND column_name = 'staking_action_type'`
    );
    hasStakingColumns = result.rows.length > 0;
  } catch {
    hasStakingColumns = false;
  }
  return hasStakingColumns;
}

async function getFinalizedHeight() {
  if (redisClient && redisClient.isOpen) {
    try {
      const cached = await redisClient.get(CROSSLINK_CACHE_KEY);
      if (cached) {
        const data = JSON.parse(cached);
        if (typeof data.finalizedHeight === 'number') return data.finalizedHeight;
      }
    } catch (e) { /* ignore */ }
  }

  if (typeof callZebraRPC === 'function') {
    try {
      const result = await callZebraRPC('get_tfl_final_block_height_and_hash');
      if (result) return result.height ?? result[0] ?? null;
    } catch (e) { /* ignore */ }
  }

  return null;
}

// ============================================================================
// HEALTH & INFO
// ============================================================================

// Health check — fast liveness probe for Docker/LB
router.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: Date.now() });
});

// Deep health check — external monitoring (Better Stack, status page)
router.get('/health/deep', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const checks = {};
  let critical = false;
  let degraded = false;

  // PostgreSQL primary (write pool)
  const writePool = req.app.locals.writePool || pool;
  try {
    const start = Date.now();
    await Promise.race([
      writePool.query('SELECT 1'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000)),
    ]);
    checks.database = { status: 'up', latency_ms: Date.now() - start };
  } catch {
    checks.database = { status: 'down' };
    critical = true;
  }

  // PostgreSQL replica + circuit breaker
  const routing = req.app.locals.poolRouting;
  if (routing && routing.hasReplica()) {
    const circuit = routing.getCircuitState();
    const replicaRole = circuit.replicaRole;
    // Single source of truth for the acceptable-lag threshold — must match
    // pool-routing.js's own circuit-breaker check, or this health endpoint
    // could report "healthy" while reads are already being routed away
    // from a lagging replica, or vice versa.
    const maxAcceptableLag = routing.MAX_ACCEPTABLE_LAG_BLOCKS ?? 3;
    if (replicaRole !== 'standby') {
      checks.replica = {
        status: replicaRole === 'not_in_recovery' ? 'role_mismatch' : replicaRole,
        role: replicaRole,
        circuit: circuit.state,
        failures: circuit.consecutiveFailures,
      };
      degraded = true;
    } else {
      try {
        const lagBlocks = await routing.replicaLagBlocks();
        const behind = routing.getCircuitState().replicaBehind === true;
        checks.replica = {
          status: circuit.state === 'OPEN' ? 'circuit_open' : behind ? 'behind' : 'up',
          role: replicaRole,
          lag_blocks: lagBlocks,
          circuit: circuit.state,
          failures: circuit.consecutiveFailures,
        };
        if (behind || lagBlocks > maxAcceptableLag || circuit.state !== 'CLOSED') degraded = true;
      } catch {
        checks.replica = {
          status: 'down',
          role: replicaRole,
          circuit: circuit.state,
          failures: circuit.consecutiveFailures,
        };
        degraded = true;
      }
    }
  } else {
    checks.replica = { status: 'not_configured' };
  }

  // Redis
  if (redisClient) {
    try {
      if (redisClient.isOpen) {
        await Promise.race([
          redisClient.ping(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
        ]);
        checks.redis = { status: 'up' };
      } else {
        checks.redis = { status: 'down' };
        degraded = true;
      }
    } catch {
      checks.redis = { status: 'down' };
      degraded = true;
    }
  } else {
    checks.redis = { status: 'not_configured' };
  }

  // Zakura/Zebra node via RPC
  try {
    const nodeHeight = await Promise.race([
      callZebraRPC('getblockcount'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000)),
    ]);
    let dbTip = chainTip.height || 0;
    if (dbTip === 0 && checks.database.status === 'up') {
      try {
        const tipResult = await writePool.query(
          "SELECT value::bigint AS h FROM indexer_state WHERE key = 'last_indexed_height'"
        );
        if (tipResult.rows.length > 0) dbTip = Number(tipResult.rows[0].h);
      } catch { /* fall through with 0 */ }
    }
    const nodeLag = Math.abs(nodeHeight - dbTip);
    checks.node = { status: 'up', height: nodeHeight, db_height: dbTip };
    if (networkName() === 'crosslink-testnet') {
      // Crosslink indexes the persisted RocksDB tip, behind the in-memory RPC
      // tip. Require a fresh durable-tip observation and a caught-up indexer.
      const observation = await writePool.query(
        "SELECT value::bigint AS height, EXTRACT(EPOCH FROM (NOW() - updated_at)) AS age FROM indexer_state WHERE key = 'last_seen_state_tip'"
      );
      const durable = observation.rows[0];
      const durableHeight = durable ? Number(durable.height) : null;
      const age = durable ? Number(durable.age) : null;
      checks.node.durable_state_height = durableHeight;
      checks.node.durable_observation_age_seconds = age;
      checks.node.rpc_to_durable_gap = durableHeight === null ? null : nodeHeight - durableHeight;
      if (durableHeight === null || age < 0 || age > 60 ||
          Math.abs(dbTip - durableHeight) > 3 || nodeHeight < durableHeight ||
          nodeHeight - durableHeight > 110) degraded = true;
    } else if (dbTip > 0 && nodeLag > 10) degraded = true;
  } catch {
    checks.node = { status: 'down' };
    critical = true;
  }

  // Data freshness from the writer's own clocks. /health stays a liveness
  // probe; this is what external monitors should alert on. Crosslink has its
  // own durable-tip check above.
  if (networkName() !== 'crosslink-testnet' && checks.database.status === 'up') {
    try {
      const freshness = await Promise.race([
        readIndexerFreshness(writePool),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000)),
      ]);
      checks.indexer = freshness;
      if (freshness.status !== 'fresh') degraded = true;
    } catch {
      checks.indexer = { status: 'unknown' };
      degraded = true;
    }
  }

  if (process.env.SUBSIDY_ALLOCATION_HEALTH_FILE) {
    checks.subsidy_allocations = await readAllocationHealth(process.env.SUBSIDY_ALLOCATION_HEALTH_FILE, networkName());
    if (checks.subsidy_allocations.status !== 'up') critical = true;
  }

  const status = critical ? 'unhealthy' : degraded ? 'degraded' : 'healthy';
  const httpCode = critical ? 503 : 200;

  res.status(httpCode).json({
    status,
    checks,
    timestamp: new Date().toISOString(),
  });
});

// Get blockchain info (current height, etc.)
router.get('/api/info', async (req, res) => {
  try {
    const result = await pool.query('SELECT MAX(height) as max_height FROM blocks');
    // pg returns BIGINT columns as strings; block height is always well within
    // Number.MAX_SAFE_INTEGER, so coerce here instead of leaking a string to
    // every consumer of this "numeric info" endpoint.
    const currentHeight = Number(result.rows[0]?.max_height ?? 0);

    res.json({
      blocks: currentHeight,
      height: currentHeight,
    });
  } catch (error) {
    logSafeError('Error fetching blockchain info:', error);
    res.status(500).json({ error: 'Failed to fetch blockchain info' });
  }
});

// ============================================================================
// BLOCK LIST (cursor-based pagination for /blocks page)
// ============================================================================

router.get('/api/blocks/list', async (req, res) => {
  try {
    // Explicit query fields also drive the v1/OpenAPI inventory.
    const { software, pool: poolFilter, order, from, to, min_height, max_height, min_interval, max_interval, min_size, max_size, min_fees, max_fees, min_txs, max_txs } = req.query;
    const filters = parseBlockFilters({ software, pool: poolFilter, order, from, to, min_height, max_height, min_interval, max_interval, min_size, max_size, min_fees, max_fees, min_txs, max_txs });
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 100);
    const cursor = req.query.cursor ? parseInt(req.query.cursor) : null;
    const direction = req.query.direction || 'next'; // 'next' = older, 'prev' = newer
    const normalizedDirection = direction === 'prev' ? 'prev' : 'next';
    const isLatest = cursor === null;
    if ([software,poolFilter,order,from,to,min_height,max_height,min_interval,max_interval,min_size,max_size,min_fees,max_fees,min_txs,max_txs].some(value=>value!==undefined)) {
      const cached = await listCache.getOrLoad({
        family: 'blocks-software-v1', params:{...filters,limit,cursor,direction:normalizedDirection,tipHeight:chainTip.height,tipHash:chainTip.hash || ''},
        freshTtlSeconds:15,staleTtlSeconds:16,cacheable:true,shouldCache:value=>value?.success===true,
        load:async()=>{
          const data=await filteredBlocks(pool,filters,{limit,cursor,direction:normalizedDirection});
          data.blocks.forEach(b=>{b.miner_pool=getPoolName(b.miner_address, b.coinbase_hex);});
          return data;
        },
      });
      applyListCacheHeaders(res,cached);
      return res.json(cached.value);
    }

    const cacheable = isCanonicalIntegerQuery(req.query.limit)
      && isCanonicalIntegerQuery(req.query.cursor)
      && isKnownDirection(req.query.direction);

    const cached = await listCache.getOrLoad({
      family: 'blocks-list',
      params: {
        limit,
        cursor: Number.isFinite(cursor) ? cursor : null,
        direction: isLatest ? 'next' : normalizedDirection,
        tipHeight: chainTip.height,
      },
      freshTtlSeconds: isLatest ? 15 : 300,
      staleTtlSeconds: isLatest ? 300 : 3600,
      cacheable,
      shouldCache: value => value?.success === true,
      load: async ({ measure }) => {
        // Get max height for page calculation
        const maxResult = await measure(
          'db_max_height',
          () => pool.query('SELECT MAX(height) as max_height FROM blocks')
        );
        const maxHeight = parseInt(maxResult.rows[0]?.max_height) || 0;

        let result;
        if (cursor === null) {
          result = await measure(
            'db_blocks',
            () => pool.query(
              `SELECT height, hash, timestamp, transaction_count, size, difficulty, miner_address, coinbase_hex, total_fees
               FROM blocks ORDER BY height DESC LIMIT $1`,
              [limit]
            )
          );
        } else if (direction === 'prev') {
          result = await measure(
            'db_blocks',
            () => pool.query(
              `SELECT height, hash, timestamp, transaction_count, size, difficulty, miner_address, coinbase_hex, total_fees
               FROM blocks WHERE height > $1 ORDER BY height ASC LIMIT $2`,
              [cursor, limit]
            )
          );
          result.rows.reverse();
        } else {
          result = await measure(
            'db_blocks',
            () => pool.query(
              `SELECT height, hash, timestamp, transaction_count, size, difficulty, miner_address, coinbase_hex, total_fees
               FROM blocks WHERE height < $1 ORDER BY height DESC LIMIT $2`,
              [cursor, limit]
            )
          );
        }

        const finalizedHeight = await measure('finality', () => getFinalizedHeight());
        const rows = result.rows.map(b => {
          if (finalizedHeight !== null) {
            b.finality_status = parseInt(b.height) <= finalizedHeight ? 'Finalized' : 'NotYetFinalized';
          }
          b.miner_pool = getPoolName(b.miner_address, b.coinbase_hex);
          return b;
        });
        const firstHeight = rows.length > 0 ? parseInt(rows[0].height) : null;
        const lastHeight = rows.length > 0 ? parseInt(rows[rows.length - 1].height) : null;

        const page = firstHeight !== null ? Math.floor((maxHeight - firstHeight) / limit) + 1 : 1;
        const totalPages = Math.ceil(maxHeight / limit);

        return {
          success: true,
          blocks: rows,
          pagination: {
            page,
            totalPages,
            total: maxHeight,
            limit,
            hasNext: lastHeight !== null && lastHeight > 1,
            hasPrev: firstHeight !== null && firstHeight < maxHeight,
            nextCursor: lastHeight,
            prevCursor: firstHeight,
          },
        };
      },
    });

    applyListCacheHeaders(res, cached);
    res.json(cached.value);
  } catch (error) {
    if (error instanceof SoftwareQueryError) {
      return res.status(error.status).json(error.response('Invalid block filters'));
    }
    logSafeError('Error fetching blocks list:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch blocks' });
  }
});

// ============================================================================
// BLOCK ROUTES
// ============================================================================

// Get recent blocks
router.get('/api/blocks', async (req, res) => {
  try {
    const { limit, offset, requestedOffset, offsetExceeded } = parseSafeListPagination(req.query, {
      defaultLimit: 10,
      maxLimit: 100,
      maxOffset: MAX_BLOCKS_OFFSET,
    });

    if (offsetExceeded) {
      return res.status(400).json(offsetExceededError({
        requestedOffset,
        maxOffset: MAX_BLOCKS_OFFSET,
        cursorHint: 'Use the cursor-based /api/blocks/list endpoint for deep pagination.',
      }));
    }

    const result = await pool.query(
      `SELECT
        height,
        hash,
        timestamp,
        transaction_count,
        size,
        difficulty,
        miner_address,
        total_fees
      FROM blocks
      ORDER BY height DESC
      LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    const [countResult, finalizedHeight] = await Promise.all([
      pool.query('SELECT MAX(height) as max_height FROM blocks'),
      getFinalizedHeight(),
    ]);
    const totalBlocks = countResult.rows[0]?.max_height || 0;

    const blocks = result.rows.map(b => {
      if (finalizedHeight !== null) {
        b.finality_status = parseInt(b.height) <= finalizedHeight ? 'Finalized' : 'NotYetFinalized';
      }
      b.miner_pool = getPoolName(b.miner_address, b.coinbase_hex);
      return b;
    });

    // Legacy offset-paginated endpoint. Kept for backwards compatibility with
    // /api/blocks/list (cursor-based, already list-cached above); a short
    // cache window still helps repeat/crawler requests without risking stale
    // data past a block interval.
    res.set('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=120');
    res.json({
      blocks,
      pagination: {
        limit,
        offset,
        total: totalBlocks,
        hasMore: offset + limit < totalBlocks,
      },
    });
  } catch (error) {
    logSafeError('Error fetching blocks:', error);
    res.status(500).json({ error: 'Failed to fetch blocks' });
  }
});

function parseBlockIdentifier(param) {
  if (/^[a-fA-F0-9]{64}$/.test(param)) {
    return { type: 'hash', value: param.toLowerCase() };
  }
  if (/^\d+$/.test(param)) {
    const height = parseInt(param, 10);
    if (height < 0 || height > 100_000_000) return null;
    return { type: 'height', value: height };
  }
  return null;
}

async function fetchCanonicalBlockSummary(blockHeight) {
  const result = await pool.query(
    `SELECT height, hash, timestamp, transaction_count, size, miner_address, coinbase_hex,
            ${firstSeenSql('blocks.hash')} as first_seen_at
     FROM blocks WHERE height = $1`,
    [blockHeight]
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  const poolInfo = getPoolInfo(row.miner_address, row.coinbase_hex);
  return {
    height: parseInt(row.height),
    hash: row.hash,
    firstSeenAt: row.first_seen_at || null,
    timestamp: parseInt(row.timestamp),
    transaction_count: row.transaction_count,
    size: row.size,
    miner_address: row.miner_address,
    miner_pool: poolInfo?.name || null,
    miner_pool_url: poolInfo?.url || null,
    miner_pool_region: poolInfo?.region || null,
    miner_pool_is_funding_stream: poolInfo?.isFundingStream || false,
    miner_pool_attribution: (poolInfo?.name && poolInfo.attribution) || null,
  };
}

// Archive tables for a given orphan source. Table names are constants, never
// request input. observer_orphan_* (migration 045) holds blocks parsed from
// observer captures and stays separate from node-reorg orphaned_* tables.
const ORPHAN_ARCHIVES = Object.freeze({
  node: Object.freeze({
    transactions: 'orphaned_transactions',
    inputs: 'orphaned_transaction_inputs',
    outputs: 'orphaned_transaction_outputs',
  }),
  observer: Object.freeze({
    transactions: 'observer_orphan_transactions',
    inputs: 'observer_orphan_transaction_inputs',
    outputs: 'observer_orphan_transaction_outputs',
  }),
});

const zatOrNull = (value) => (value == null ? null : parseInt(value));

async function buildOrphanedBlockResponse(orphanRow, archive = ORPHAN_ARCHIVES.node) {
  const blockHeight = parseInt(orphanRow.height);
  const blockHash = orphanRow.hash;
  const canonicalBlock = await fetchCanonicalBlockSummary(blockHeight);
  const poolInfo = getPoolInfo(orphanRow.miner_address, orphanRow.coinbase_hex);

  let transactions = [];
  try {
    const txResult = await pool.query(
      `SELECT txid, block_height, tx_index, version, size, fee, is_coinbase,
              vin_count, vout_count, total_input, total_output,
              has_sapling, has_orchard, has_sprout, has_ironwood, has_shielded_data,
              sapling_spend_count, sapling_output_count, orchard_actions, ironwood_actions,
              sprout_joinsplit_count,
              value_balance, value_balance_sapling, value_balance_orchard, value_balance_ironwood,
              flow_type, privacy_score, "timestamp", expiry_height,
              EXISTS (SELECT 1 FROM transactions current_tx
                      JOIN blocks current_block ON current_block.height = current_tx.block_height
                        AND current_block.hash = current_tx.block_hash
                      WHERE current_tx.txid = archived_tx.txid) as canonical_available
       FROM ${archive.transactions} archived_tx
       WHERE block_hash = $1
       ORDER BY tx_index ASC`,
      [blockHash]
    );

    // Batch inputs/outputs for every tx in this orphaned block into 2 queries
    // instead of 2 sequential round trips per transaction (was N+1 I/O for an
    // N-transaction orphaned block).
    const txids = txResult.rows.map(tx => tx.txid);
    const [inputsResult, outputsResult] = txids.length > 0
      ? await Promise.all([
          pool.query(
            `SELECT txid, vout_index, prev_txid, prev_vout, address, value, coinbase
             FROM ${archive.inputs} WHERE block_hash = $1 AND txid = ANY($2::text[])
             ORDER BY txid, vout_index ASC`,
            [blockHash, txids]
          ),
          pool.query(
            `SELECT txid, vout_index, value, address, script_type
             FROM ${archive.outputs} WHERE block_hash = $1 AND txid = ANY($2::text[])
             ORDER BY txid, vout_index ASC`,
            [blockHash, txids]
          ),
        ])
      : [{ rows: [] }, { rows: [] }];

    const inputsByTxid = {};
    for (const input of inputsResult.rows) {
      (inputsByTxid[input.txid] || (inputsByTxid[input.txid] = [])).push(input);
    }
    const outputsByTxid = {};
    for (const output of outputsResult.rows) {
      (outputsByTxid[output.txid] || (outputsByTxid[output.txid] = [])).push(output);
    }

    transactions = txResult.rows.map(tx => ({
      txid: tx.txid,
      canonical_available: tx.canonical_available === true,
      block_height: parseInt(tx.block_height),
      tx_index: tx.tx_index,
      version: tx.version,
      size: tx.size,
      fee: tx.fee == null ? null : parseInt(tx.fee),
      is_coinbase: tx.is_coinbase,
      timestamp: tx.timestamp ? parseInt(tx.timestamp) : null,
      expiry_height: tx.expiry_height,
      vin_count: tx.vin_count || 0,
      vout_count: tx.vout_count || 0,
      // NULL total_input means an input value is unknown (observer archives).
      total_input: tx.total_input == null ? null : parseInt(tx.total_input),
      total_output: tx.total_output ? parseInt(tx.total_output) : 0,
      has_sapling: tx.has_sapling,
      has_orchard: tx.has_orchard,
      has_sprout: tx.has_sprout,
      has_ironwood: tx.has_ironwood,
      has_shielded_data: tx.has_shielded_data,
      sapling_spend_count: tx.sapling_spend_count || 0,
      sapling_output_count: tx.sapling_output_count || 0,
      orchard_actions: tx.orchard_actions || 0,
      ironwood_actions: tx.ironwood_actions || 0,
      sprout_joinsplit_count: tx.sprout_joinsplit_count || 0,
      value_balance: tx.value_balance ? parseInt(tx.value_balance) : 0,
      value_balance_sapling: tx.value_balance_sapling ? parseInt(tx.value_balance_sapling) : 0,
      value_balance_orchard: tx.value_balance_orchard ? parseInt(tx.value_balance_orchard) : 0,
      value_balance_ironwood: tx.value_balance_ironwood ? parseInt(tx.value_balance_ironwood) : 0,
      flow_type: tx.flow_type,
      privacy_score: tx.privacy_score,
      vin: (inputsByTxid[tx.txid] || []).map(i => ({
        vout_index: i.vout_index,
        prev_txid: i.prev_txid,
        prev_vout: i.prev_vout,
        address: i.address,
        value: zatOrNull(i.value),
        coinbase: i.coinbase,
      })),
      vout: (outputsByTxid[tx.txid] || []).map(o => ({
        vout_index: o.vout_index,
        value: o.value ? parseInt(o.value) : 0,
        address: o.address,
        script_type: o.script_type,
      })),
    }));
  } catch (err) {
    logSafeError('[BLOCK] Failed to load orphaned transactions:', err);
    throw err;
  }

  const metadata = orphanRow.block_metadata || {};
  return {
    version: metadata.version ?? null,
    merkle_root: metadata.merkle_root ?? null,
    bits: metadata.bits ?? null,
    nonce: metadata.nonce ?? null,
    solution: metadata.solution ?? null,
    total_fees: metadata.total_fees ?? null,
    final_sapling_root: metadata.final_sapling_root ?? orphanRow.final_sapling_root ?? null,
    final_orchard_root: metadata.final_orchard_root ?? orphanRow.final_orchard_root ?? null,
    final_ironwood_root: metadata.final_ironwood_root ?? orphanRow.final_ironwood_root ?? null,
    coinbase_hex: metadata.coinbase_hex ?? orphanRow.coinbase_hex ?? null,
    firstSeenAt: orphanRow.first_seen_at || null,
    firstIndexedAt: orphanRow.first_indexed_at || null,
    rawBlockAvailable: orphanRow.raw_block_available === true,
    archivedTransactionCount: transactions.length,
    transactionArchiveComplete: transactions.length === Number(orphanRow.transaction_count) && transactions.length > 0,
    height: blockHeight,
    hash: blockHash,
    timestamp: orphanRow.timestamp ? parseInt(orphanRow.timestamp) : null,
    transaction_count: orphanRow.transaction_count || 0,
    size: orphanRow.size || 0,
    difficulty: orphanRow.difficulty,
    previous_block_hash: orphanRow.previous_block_hash,
    miner_address: orphanRow.miner_address,
    isOrphaned: true,
    orphanSource: orphanRow.source,
    orphanDetectedAt: orphanRow.detected_at,
    canonicalBlock,
    transactions,
    transactionCount: orphanRow.transaction_count || 0,
    confirmations: 0,
    miner_pool: poolInfo?.name || null,
    miner_pool_url: poolInfo?.url || null,
    miner_pool_region: poolInfo?.region || null,
    miner_pool_is_funding_stream: poolInfo?.isFundingStream || false,
    miner_pool_attribution: (poolInfo?.name && poolInfo.attribution) || null,
  };
}

// Zcash block header: 140 fixed bytes, then a CompactSize Equihash solution,
// then a CompactSize transaction count. Returns null when the bytes are short.
function readCompactSize(buf, offset) {
  if (offset >= buf.length) return null;
  const first = buf[offset];
  if (first < 0xfd) return { value: first, next: offset + 1 };
  const width = first === 0xfd ? 2 : first === 0xfe ? 4 : 8;
  if (offset + 1 + width > buf.length) return null;
  let value = 0;
  for (let i = width - 1; i >= 0; i--) value = value * 256 + buf[offset + 1 + i];
  return Number.isSafeInteger(value) ? { value, next: offset + 1 + width } : null;
}

function rawBlockTransactionCount(prefix) {
  if (!Buffer.isBuffer(prefix)) return null;
  const solution = readCompactSize(prefix, 140);
  if (!solution) return null;
  const count = readCompactSize(prefix, solution.next + solution.value);
  return count ? count.value : null;
}

// Observer-only orphan: a competing block our observer nodes received but our
// indexer never adopted. Only header facts are stored; transaction count and
// size come from the raw block while it is retained and are otherwise unknown.
async function findObserverOrphan(hash) {
  const result = await pool.query(
    `SELECT c.height, c.hash, c.timestamp, c.first_seen_at, c.miner_address, c.coinbase_hex,
            c.previous_block_hash,
            octet_length(c.raw_block) AS raw_size,
            substring(c.raw_block FROM 1 FOR 1600) AS raw_prefix,
            ${observerCountSql('c.hash')} AS observer_count
     FROM captured_blocks c
     WHERE c.hash = $1
       AND NOT EXISTS (SELECT 1 FROM blocks canonical WHERE canonical.hash = c.hash)
       AND EXISTS (SELECT 1 FROM blocks r WHERE r.height = c.height AND r.hash <> c.hash)`,
    [hash]
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  const blockHeight = parseInt(row.height);
  const poolInfo = getPoolInfo(row.miner_address, row.coinbase_hex);
  const transactionCount = rawBlockTransactionCount(row.raw_prefix);
  const size = row.raw_size == null ? null : Number(row.raw_size);
  return {
    height: blockHeight,
    hash: row.hash,
    timestamp: row.timestamp != null ? parseInt(row.timestamp) : null,
    transaction_count: transactionCount,
    transactionCount,
    size,
    previous_block_hash: row.previous_block_hash,
    miner_address: row.miner_address,
    coinbase_hex: row.coinbase_hex ?? null,
    coinbase_text: decodeCoinbaseText(row.coinbase_hex),
    firstSeenAt: row.first_seen_at || null,
    rawBlockAvailable: size != null,
    archivedTransactionCount: 0,
    transactionArchiveComplete: false,
    isOrphaned: true,
    orphanSource: 'observers',
    observerCount: row.observer_count ?? null,
    canonicalBlock: await fetchCanonicalBlockSummary(blockHeight),
    transactions: [],
    confirmations: 0,
    miner_pool: poolInfo?.name || null,
    miner_pool_url: poolInfo?.url || null,
    miner_pool_region: poolInfo?.region || null,
    miner_pool_is_funding_stream: poolInfo?.isFundingStream || false,
    miner_pool_attribution: (poolInfo?.name && poolInfo.attribution) || null,
  };
}

// Observer-only orphan parsed by the indexer's archive job (migration 045):
// full transactions, inputs and outputs, same response shape as node-reorg
// orphans, but still labelled orphanSource 'observers'. Re-checks the
// observer-only rule so a block that later became canonical or was reorged by
// our node never shows a stale observer copy. Before 045 is applied the table
// is missing and the header-only capture fallback answers instead.
async function findArchivedObserverOrphan(hash) {
  let result;
  try {
    result = await pool.query(
      `SELECT a.height, a.hash, a."timestamp", a.transaction_count, a.size, a.difficulty,
              a.miner_address, a.previous_block_hash, a.source, (a.detected_at AT TIME ZONE 'UTC') AS detected_at,
              a.coinbase_hex, a.final_sapling_root, a.final_orchard_root, a.final_ironwood_root,
              (a.first_indexed_at AT TIME ZONE 'UTC') AS first_indexed_at, a.block_metadata, a.unresolved_inputs,
              (c.raw_block IS NOT NULL) AS raw_block_available,
              c.first_seen_at,
              ${observerCountSql('a.hash')} AS observer_count
       FROM observer_orphan_blocks a
       JOIN captured_blocks c ON c.hash = a.hash
       WHERE a.hash = $1
         AND NOT EXISTS (SELECT 1 FROM blocks canonical WHERE canonical.hash = a.hash)
         AND NOT EXISTS (SELECT 1 FROM orphaned_blocks ob WHERE ob.hash = a.hash)
         AND EXISTS (SELECT 1 FROM blocks r WHERE r.height = a.height AND r.hash <> a.hash)`,
      [hash]
    );
  } catch (error) {
    if (error && error.code === '42P01') return null; // undefined_table: 045 not applied yet
    throw error;
  }
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  const response = await buildOrphanedBlockResponse(row, ORPHAN_ARCHIVES.observer);
  return {
    ...response,
    coinbase_text: decodeCoinbaseText(response.coinbase_hex),
    orphanSource: 'observers',
    orphanArchive: 'observer',
    observerCount: row.observer_count ?? null,
    unresolvedInputCount: row.unresolved_inputs == null ? null : Number(row.unresolved_inputs),
  };
}

// Get block by height or hash
router.get('/api/block/:heightOrHash', async (req, res) => {
  try {
    const param = req.params.heightOrHash;
    const identifier = parseBlockIdentifier(param);

    if (!identifier) {
      return res.status(400).json({ error: 'Invalid block height or hash' });
    }

    const isHash = identifier.type === 'hash';
    const height = isHash ? null : identifier.value;

    // Get block details by height or hash
    const blockResult = await pool.query(
      `SELECT
        height,
        hash,
        timestamp,
        transaction_count,
        size,
        difficulty,
        previous_block_hash,
        version,
        merkle_root,
        final_sapling_root,
        final_orchard_root,
        final_ironwood_root,
        bits,
        nonce,
        solution,
        total_fees,
        miner_address,
        coinbase_hex,
        ${firstSeenSql('blocks.hash')} as first_seen_at
      FROM blocks
      WHERE ${isHash ? 'hash = $1' : 'height = $1'}`,
      [isHash ? identifier.value : height]
    );

    // Hash lookup: fall back to orphaned_blocks if not on canonical chain
    if (blockResult.rows.length === 0 && isHash) {
      const orphanResult = await pool.query(
        `SELECT height, hash, timestamp, transaction_count, size, difficulty,
                miner_address, previous_block_hash, source, (detected_at AT TIME ZONE 'UTC') AS detected_at,
                coinbase_hex, final_sapling_root, final_orchard_root, final_ironwood_root,
                (first_indexed_at AT TIME ZONE 'UTC') AS first_indexed_at, block_metadata, (raw_hex IS NOT NULL) as raw_block_available,
                ${firstSeenSql('orphaned_blocks.hash')} as first_seen_at
         FROM orphaned_blocks WHERE hash = $1 AND source IS DISTINCT FROM 'external'`,
        [identifier.value]
      );

      if (orphanResult.rows.length === 0) {
        const archivedObserverOrphan = await findArchivedObserverOrphan(identifier.value);
        if (archivedObserverOrphan) {
          res.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
          return res.json(archivedObserverOrphan);
        }
        const observerOrphan = await findObserverOrphan(identifier.value);
        if (!observerOrphan) {
          return res.status(404).json({ error: 'Block not found' });
        }
        res.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
        return res.json(observerOrphan);
      }

      // Orphaned blocks are a permanent historical record once detected, but
      // keep the window short-ish: SEO/reorg-monitor pages sometimes attach a
      // corrected canonicalBlock summary shortly after detection.
      res.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
      return res.json(await buildOrphanedBlockResponse(orphanResult.rows[0]));
    }

    if (blockResult.rows.length === 0) {
      return res.status(404).json({ error: 'Block not found' });
    }

    const block = blockResult.rows[0];
    const blockHeight = parseInt(block.height);

    // The server-rendered block page only needs enough data to establish the
    // canonical URL and render a meaningful summary. Loading every transaction,
    // input, and output here made crawler requests fan out into expensive detail
    // queries and caused historical block pages to time out under concurrent
    // crawling. Keep the full response as the default for API consumers.
    if (req.query.summary === '1') {
      const poolInfo = getPoolInfo(block.miner_address, block.coinbase_hex);
      const transactionCount = Number(block.transaction_count) || 0;

      res.set('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=300');
      return res.json({
        height: blockHeight,
        hash: block.hash,
        timestamp: block.timestamp ? parseInt(block.timestamp) : null,
        transaction_count: transactionCount,
        transactionCount,
        size: Number(block.size) || 0,
        isOrphaned: false,
        miner_address: block.miner_address,
        miner_pool: poolInfo?.name || null,
        miner_pool_url: poolInfo?.url || null,
        miner_pool_region: poolInfo?.region || null,
        miner_pool_is_funding_stream: poolInfo?.isFundingStream || false,
        miner_pool_attribution: (poolInfo?.name && poolInfo.attribution) || null,
      });
    }

    // Bind transactions to the block's immutable hash. Heights can identify
    // different blocks over time when the chain reorganizes.
    const staking = await checkStakingColumns(pool);
    const stakingCols = staking
      ? ', staking_action_type, staking_bond_key, staking_delegatee, staking_amount_zats'
      : '';
    const txResult = await pool.query(
      `SELECT
        txid, block_height, block_hash, block_time, size, version, locktime,
        vin_count, vout_count, value_balance, value_balance_sapling,
        value_balance_orchard, value_balance_ironwood,
        has_sapling, has_orchard, has_ironwood, has_sprout,
        ironwood_actions, orchard_actions, sapling_spend_count, sapling_output_count,
        fee, total_input, total_output, is_coinbase,
        tx_index${stakingCols}
      FROM transactions
      WHERE block_hash = $1
      ORDER BY tx_index`,
      [block.hash]
    );

    // Get all inputs and outputs for all transactions in this block (optimized: 2 queries instead of N)
    const txids = txResult.rows.map(tx => tx.txid);

    const [inputsResult, outputsResult] = await Promise.all([
      pool.query(
        `SELECT txid, prev_txid, prev_vout, address, value, vout_index
         FROM transaction_inputs
         WHERE txid = ANY($1::text[])
         ORDER BY txid, vout_index`,
        [txids]
      ),
      pool.query(
        `SELECT txid, address, value, vout_index, spent
         FROM transaction_outputs
         WHERE txid = ANY($1::text[])
         ORDER BY txid, vout_index`,
        [txids]
      )
    ]);

    // Group inputs and outputs by txid
    const inputsByTxid = {};
    const outputsByTxid = {};

    inputsResult.rows.forEach(input => {
      if (!inputsByTxid[input.txid]) {
        inputsByTxid[input.txid] = [];
      }
      inputsByTxid[input.txid].push(input);
    });

    outputsResult.rows.forEach(output => {
      if (!outputsByTxid[output.txid]) {
        outputsByTxid[output.txid] = [];
      }
      outputsByTxid[output.txid].push(output);
    });

    // Attach inputs and outputs to transactions
    const transactions = txResult.rows.map(tx => {
      const inputs = inputsByTxid[tx.txid] || [];
      const outputs = outputsByTxid[tx.txid] || [];
      // NU8 post-quantum (Bonsai) entries carry a `tu…` PQ address. The
      // direction follows lib/bonsai-sql bonsaiFlowSql: into, out, or within.
      const pqIn = inputs.some(i => isPqAddress(i.address));
      const pqOut = outputs.some(o => isPqAddress(o.address));
      const legacyIn = inputs.some(i => i.address && !isPqAddress(i.address));
      const legacyOut = outputs.some(o => o.address && !isPqAddress(o.address));
      const bonsaiFlow = !pqIn && !pqOut ? null
        : !pqIn ? 'into'
        : !pqOut ? 'out'
        : legacyOut && !legacyIn ? 'out'
        : legacyIn && !legacyOut ? 'into'
        : 'within';
      return {
        ...tx,
        has_bonsai: pqIn || pqOut,
        bonsai_flow: bonsaiFlow,
        inputs,
        outputs,
      };
    });

    const [currentHeightResult, finalizedHeight] = await Promise.all([
      pool.query('SELECT MAX(height) as max_height FROM blocks'),
      getFinalizedHeight(),
    ]);
    const currentHeight = currentHeightResult.rows[0]?.max_height || blockHeight;
    const confirmations = currentHeight - blockHeight + 1;

    const poolInfo = getPoolInfo(block.miner_address, block.coinbase_hex);
    const coinbaseText = decodeCoinbaseText(block.coinbase_hex);

    let nextBlockHash = null;
    if (blockHeight < currentHeight) {
      const nextResult = await pool.query(
        'SELECT hash FROM blocks WHERE height = $1',
        [blockHeight + 1]
      );
      nextBlockHash = nextResult.rows[0]?.hash || null;
    }

    const { first_seen_at: firstSeenAt, ...blockFields } = block;
    const response = {
      ...blockFields,
      firstSeenAt: firstSeenAt || null,
      next_block_hash: nextBlockHash,
      confirmations,
      transactions,
      transactionCount: transactions.length,
      isOrphaned: false,
      miner_pool: poolInfo?.name || null,
      miner_pool_url: poolInfo?.url || null,
      miner_pool_region: poolInfo?.region || null,
      miner_pool_is_funding_stream: poolInfo?.isFundingStream || false,
      miner_pool_attribution: (poolInfo?.name && poolInfo.attribution) || null,
      coinbase_text: coinbaseText,
    };

    if (finalizedHeight !== null) {
      response.finality_status = blockHeight <= finalizedHeight ? 'Finalized' : 'NotYetFinalized';
    }

    // Backwards-compatible addition: only a response header, never a body
    // change. A finalized block (or one with many confirmations, when the
    // TFL finality RPC is unavailable) cannot be replaced by a reorg, so it
    // is safe to cache aggressively; a recent/unconfirmed-relative block is
    // cached briefly to stay correct across a possible reorg.
    const isEffectivelyFinal = finalizedHeight !== null
      ? blockHeight <= finalizedHeight
      : confirmations >= 100;
    res.set('Cache-Control', isEffectivelyFinal
      ? 'public, s-maxage=3600, stale-while-revalidate=86400, immutable'
      : 'public, s-maxage=15, stale-while-revalidate=120');

    res.json(response);
  } catch (error) {
    logSafeError('Error fetching block:', error);
    res.status(500).json({ error: 'Failed to fetch block' });
  }
});

// ============================================================================
// ANCHOR ROOT SEARCH (wallet debugging)
// ============================================================================

router.get('/api/search/anchor/:root', async (req, res) => {
  try {
    const { root } = req.params;

    if (!root || !/^[a-fA-F0-9]{64}$/.test(root)) {
      return res.status(400).json({ error: 'Invalid anchor root (expected 64-char hex)' });
    }

    const rootLower = root.toLowerCase();

    // Sort each pool before limiting. height + 0 prevents a backward scan of
    // the height index through millions of unrelated blocks.
    const canonicalResult = await pool.query(
      `(SELECT height, hash, timestamp, final_sapling_root, final_orchard_root, final_ironwood_root, miner_address, coinbase_hex
        FROM blocks WHERE final_sapling_root = $1 ORDER BY height + 0 DESC LIMIT 10)
       UNION ALL
       (SELECT height, hash, timestamp, final_sapling_root, final_orchard_root, final_ironwood_root, miner_address, coinbase_hex
        FROM blocks WHERE final_orchard_root = $1 ORDER BY height + 0 DESC LIMIT 10)
       UNION ALL
       (SELECT height, hash, timestamp, final_sapling_root, final_orchard_root, final_ironwood_root, miner_address, coinbase_hex
        FROM blocks WHERE final_ironwood_root = $1 ORDER BY height + 0 DESC LIMIT 10)
       ORDER BY height DESC LIMIT 10`,
      [rootLower]
    );

    // Search orphaned blocks
    const orphanResult = await pool.query(
      `(SELECT height, hash, timestamp, final_sapling_root, final_orchard_root, final_ironwood_root, miner_address, coinbase_hex, (detected_at AT TIME ZONE 'UTC') AS detected_at
        FROM orphaned_blocks WHERE final_sapling_root = $1 ORDER BY height DESC LIMIT 10)
       UNION ALL
       (SELECT height, hash, timestamp, final_sapling_root, final_orchard_root, final_ironwood_root, miner_address, coinbase_hex, (detected_at AT TIME ZONE 'UTC') AS detected_at
        FROM orphaned_blocks WHERE final_orchard_root = $1 ORDER BY height DESC LIMIT 10)
       UNION ALL
       (SELECT height, hash, timestamp, final_sapling_root, final_orchard_root, final_ironwood_root, miner_address, coinbase_hex, (detected_at AT TIME ZONE 'UTC') AS detected_at
        FROM orphaned_blocks WHERE final_ironwood_root = $1 ORDER BY height DESC LIMIT 10)
       ORDER BY height DESC LIMIT 10`,
      [rootLower]
    );

    function matchedPoolField(row) {
      if (row.final_ironwood_root === rootLower) return 'ironwood';
      if (row.final_orchard_root === rootLower) return 'orchard';
      return 'sapling';
    }

    const canonical = canonicalResult.rows.map(row => ({
      height: parseInt(row.height),
      hash: row.hash,
      timestamp: parseInt(row.timestamp),
      matchedField: matchedPoolField(row),
      minerAddress: row.miner_address,
      minerPool: getPoolName(row.miner_address, row.coinbase_hex),
      chain: 'canonical',
    }));

    const orphaned = orphanResult.rows.map(row => ({
      height: parseInt(row.height),
      hash: row.hash,
      timestamp: row.timestamp ? parseInt(row.timestamp) : null,
      matchedField: matchedPoolField(row),
      minerAddress: row.miner_address,
      minerPool: getPoolName(row.miner_address, row.coinbase_hex),
      chain: 'orphaned',
      detectedAt: row.detected_at,
    }));

    res.json({
      root: rootLower,
      found: canonical.length + orphaned.length > 0,
      canonical,
      orphaned,
      diagnosis: orphaned.length > 0 && canonical.length === 0
        ? 'This anchor root exists ONLY on orphaned fork(s). A wallet referencing this root is stuck on a dead fork and needs to rescan.'
        : canonical.length > 0
          ? 'This anchor root is on the canonical chain.'
          : 'This anchor root was not found. It may be a per-transaction anchor from inside a block, or an invalid root.',
    });
  } catch (error) {
    logSafeError('Error searching anchor root:', error);
    res.status(500).json({ error: 'Failed to search anchor root' });
  }
});

// ============================================================================
// SHORTENED ID SEARCH (txid / block hash prefixes)
// ============================================================================

// Resolves the shortened ids the explorer displays ("5b34c8b44d...ec9e77" or a
// bare prefix of at least 8 hex characters) against indexed transactions and
// canonical blocks. Mempool transactions are not searched.
router.get('/api/search/prefix', async (req, res) => {
  try {
    const parsed = parseIdQuery(req.query.q);
    if (!parsed) {
      return res.status(400).json({
        error: 'Invalid query (expected at least 8 hex characters, or a shortened id such as 5b34c8b44d...ec9e77)',
      });
    }
    const result = await searchIdPrefix((sql, params) => pool.query(sql, params), parsed);
    const found = result.transactions.length + result.blocks.length > 0;
    // Missing results stay briefly cached so newly mined transactions appear.
    res.set('Cache-Control', found
      ? 'public, s-maxage=30, stale-while-revalidate=120'
      : 'public, s-maxage=5');
    res.json({ prefix: parsed.prefix, suffix: parsed.suffix, ...result });
  } catch (error) {
    logSafeError('Error searching id prefix:', error);
    res.status(500).json({ error: 'Failed to search identifiers' });
  }
});

// Get archived raw block hex by hash or height
router.get('/api/block-archive/:hashOrHeight', async (req, res) => {
  try {
    const param = req.params.hashOrHeight;
    const isHeight = /^\d+$/.test(param);

    const result = await pool.query(
      `SELECT height, hash, raw_hex, reason, captured_at
       FROM block_archive
       WHERE ${isHeight ? 'height = $1' : 'hash = $1'}
       ORDER BY captured_at DESC`,
      [isHeight ? parseInt(param, 10) : param.toLowerCase()]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No archived block found' });
    }

    // Archived raw block hex is write-once, so it is always safe to cache
    // aggressively once captured.
    res.set('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400, immutable');
    res.json({
      success: true,
      blocks: result.rows.map(r => ({
        height: Number(r.height),
        hash: r.hash,
        rawHex: r.raw_hex,
        reason: r.reason,
        capturedAt: r.captured_at,
        sizeBytes: r.raw_hex.length / 2,
      })),
    });
  } catch (error) {
    logSafeError('Error fetching block archive:', error);
    res.status(500).json({ error: 'Failed to fetch archived block' });
  }
});

module.exports = router;
module.exports.rawBlockTransactionCount = rawBlockTransactionCount;
