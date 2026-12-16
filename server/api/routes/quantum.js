/**
 * Post-quantum (Bonsai, NU8) statistics for /quantum.
 *
 * GET /api/quantum/stats
 *   flows       Value entering Bonsai coins (from shielded pools, legacy
 *               transparent inputs or mining) and leaving them (to shielded
 *               pools or legacy transparent outputs): totals, per shielded
 *               pool, and per UTC day of the block. See lib/post-quantum-flows.
 *   migration   The legacy transparent -> Bonsai part of `flows`, in the
 *               earlier shape (upgraded amount, transactions, source
 *               addresses, daily series).
 *   blockSpace  For the most recent blocks: bytes, fees and transaction
 *               counts, split into Bonsai transactions and the rest.
 *   network     Activity, addresses, exposed ZEC moved into Bonsai, signing
 *               budget use and size/fee cost; see lib/post-quantum-network.
 *
 * GET /api/quantum/moves?limit=20 (1-50)
 *   The latest transactions that moved value into Bonsai coins, newest
 *   first, with the source and the part from already-exposed keys; see
 *   lib/post-quantum-moves.
 *
 * Both sections read the per-block summary that
 * server/jobs/refresh-post-quantum-flows.js maintains (migration 057; see
 * server/lib/post-quantum-flow-summary.js), classifying live only the recent
 * blocks it has not summarised yet. While the job is building or far behind,
 * `flows` and `migration` are omitted (the page shows them as unavailable).
 * Before the job's first run everything is computed live from migration 054's
 * partial indexes, which costs nothing before NU8 but grows with the Bonsai
 * history. Amounts are integer zatoshis as strings.
 */
const express = require('express');
const { logSafeError } = require('../lib/safe-log');
const { hasBonsaiSql } = require('../lib/bonsai-sql');
const { readPostQuantumFlows } = require('../lib/post-quantum-flows');
const { readQuantumSummary } = require('../../lib/post-quantum-flow-summary');
const { readPostQuantumNetwork } = require('../lib/post-quantum-network');
const { readBonsaiMoves, MAX_LIMIT: MOVES_MAX_LIMIT } = require('../lib/post-quantum-moves');
const { readExposureBreakdown, readLatestExposureBreakdown, readBonsaiTxRate } = require('../lib/quantum-exposure');

const router = express.Router();

const BLOCK_SPACE_BLOCKS = 200;
const CACHE_SECONDS = 60;
const NETWORK_CACHE_SECONDS = 300;

let pool, redisClient;
router.use((req, res, next) => {
  pool = req.app.locals.pool;
  redisClient = req.app.locals.redisClient;
  next();
});

async function cached(key, ttl, fn) {
  try {
    if (redisClient?.isOpen) {
      const hit = await redisClient.get(key);
      if (hit) return JSON.parse(hit);
    }
  } catch {}
  const data = await fn();
  try {
    if (data && redisClient?.isOpen) await redisClient.setEx(key, ttl, JSON.stringify(data));
  } catch {}
  return data;
}

// `migration` keeps its earlier shape for the legacy transparent -> Bonsai
// upgrade figures and is derived from the flows.
function migrationOf(flows) {
  return {
    upgradedZat: flows.totals.fromLegacy.zat,
    transactions: flows.totals.fromLegacy.transactions,
    sourceAddresses: flows.legacySourceAddresses,
    daily: flows.daily
      .filter((d) => d.fromLegacy !== '0')
      .map((d) => ({ date: d.date, zat: d.fromLegacy })),
  };
}

function blockSpaceOf(blocks) {
  const sum = (key) => blocks.reduce((acc, b) => acc + b[key], 0);
  const sumZat = (key) => blocks.reduce((acc, b) => acc + BigInt(b[key]), 0n).toString();
  return {
    window: BLOCK_SPACE_BLOCKS,
    totals: {
      blocks: blocks.length,
      transactions: sum('transactions'),
      bonsaiTransactions: sum('bonsaiTransactions'),
      bytes: sum('bytes'),
      bonsaiBytes: sum('bonsaiBytes'),
      feesZat: sumZat('feesZat'),
      bonsaiFeesZat: sumZat('bonsaiFeesZat'),
    },
    blocks,
  };
}

// Live fallback before the summary job's first run: per-transaction Bonsai
// probes over the recent blocks only (bounded by the window, not the history).
async function liveBlockSpace() {
  const { rows } = await pool.query(`
    WITH tip AS (SELECT MAX(height) AS h FROM blocks)
    SELECT t.block_height AS height,
           COUNT(*) AS txs,
           COUNT(*) FILTER (WHERE x.bonsai) AS bonsai_txs,
           COALESCE(SUM(t.size), 0)::bigint AS bytes,
           COALESCE(SUM(t.size) FILTER (WHERE x.bonsai), 0)::bigint AS bonsai_bytes,
           COALESCE(SUM(t.fee) FILTER (WHERE NOT t.is_coinbase), 0)::text AS fees,
           COALESCE(SUM(t.fee) FILTER (WHERE x.bonsai AND NOT t.is_coinbase), 0)::text AS bonsai_fees
    FROM transactions t
    JOIN blocks bl ON bl.height = t.block_height AND bl.hash = t.block_hash
    CROSS JOIN LATERAL (SELECT ${hasBonsaiSql('t')} AS bonsai) x
    WHERE t.block_height > (SELECT h FROM tip) - $1
    GROUP BY t.block_height
    ORDER BY t.block_height`, [BLOCK_SPACE_BLOCKS]);
  return rows.map((r) => ({
    height: Number(r.height),
    transactions: Number(r.txs),
    bonsaiTransactions: Number(r.bonsai_txs),
    bytes: Number(r.bytes),
    bonsaiBytes: Number(r.bonsai_bytes),
    feesZat: r.fees,
    bonsaiFeesZat: r.bonsai_fees,
  }));
}

async function quantumStats() {
  const summary = await readQuantumSummary(pool, { window: BLOCK_SPACE_BLOCKS });
  if (summary?.status === 'ok') {
    return { flows: summary.flows, migration: migrationOf(summary.flows), blockSpace: blockSpaceOf(summary.blockSpace) };
  }
  if (summary?.status === 'building') return { blockSpace: blockSpaceOf(summary.blockSpace) };
  const [flows, blocks] = await Promise.all([readPostQuantumFlows(pool), liveBlockSpace()]);
  return { flows, migration: migrationOf(flows), blockSpace: blockSpaceOf(blocks) };
}

router.get('/api/quantum/stats', async (req, res) => {
  try {
    // Network figures (addresses, exposed ZEC moved, signing budget, cost)
    // change slowly and scan more rows, so they keep their own longer cache.
    const [data, network] = await Promise.all([
      cached('zcash:quantum:stats', CACHE_SECONDS, quantumStats),
      cached('zcash:quantum:network', NETWORK_CACHE_SECONDS, () => readPostQuantumNetwork(pool)).catch((err) => {
        logSafeError('quantum/network error:', err);
        return null;
      }),
    ]);
    data.network = network;
    res.set('Cache-Control', `public, max-age=${CACHE_SECONDS}`);
    res.json({ success: true, ...data });
  } catch (err) {
    logSafeError('quantum/stats error:', err);
    res.status(500).json({ success: false, error: 'Post-quantum statistics are unavailable' });
  }
});

router.get('/api/quantum/moves', async (req, res) => {
  const raw = req.query.limit;
  if (raw !== undefined && !/^\d{1,3}$/.test(String(raw))) {
    return res.status(400).json({ success: false, error: `limit must be an integer from 1 to ${MOVES_MAX_LIMIT}` });
  }
  const limit = Math.min(Math.max(raw === undefined ? 20 : Number(raw), 1), MOVES_MAX_LIMIT);
  try {
    const data = await cached(`zcash:quantum:moves:${limit}`, CACHE_SECONDS, () => readBonsaiMoves(pool, { limit }));
    res.set('Cache-Control', `public, max-age=${CACHE_SECONDS}`);
    res.json({ success: true, ...data });
  } catch (err) {
    logSafeError('quantum/moves error:', err);
    res.status(500).json({ success: false, error: 'Post-quantum moves are unavailable' });
  }
});

// Who holds the exposed transparent balance and how long it has been idle.
// Served from the hourly snapshot (server/jobs/snapshot-quantum-exposure.js);
// the live scan (~15 s on mainnet) is only a fallback before the first one.
router.get('/api/quantum/exposure', async (req, res) => {
  try {
    const data = await cached('zcash:quantum:exposure', NETWORK_CACHE_SECONDS,
      async () => (await readLatestExposureBreakdown(pool)) ?? { ...(await readExposureBreakdown(pool)), source: 'live' });
    res.set('Cache-Control', `public, max-age=${CACHE_SECONDS}`);
    res.json({ success: true, ...data });
  } catch (err) {
    logSafeError('quantum/exposure error:', err);
    res.status(500).json({ success: false, error: 'Quantum exposure breakdown is unavailable' });
  }
});

// Daily share of transactions that use Bonsai, from the post-quantum summary.
router.get('/api/quantum/daily', async (req, res) => {
  try {
    const data = await cached('zcash:quantum:daily', CACHE_SECONDS, () => readBonsaiTxRate(pool));
    res.set('Cache-Control', `public, max-age=${CACHE_SECONDS}`);
    res.json({ success: true, ...data });
  } catch (err) {
    logSafeError('quantum/daily error:', err);
    res.status(500).json({ success: false, error: 'Daily post-quantum statistics are unavailable' });
  }
});

module.exports = router;
