/**
 * Stats Routes
 *
 * Handles statistics endpoints:
 * - GET /api/privacy-stats - Privacy statistics from pre-calculated table
 * - GET /api/stats/shielded-count - Shielded transaction count since date
 * - GET /api/stats/shielded-daily - Daily shielded counts for date range
 */

const express = require('express');
const router = express.Router();
const { getShieldedCountSince, getShieldedCountSimple, getShieldedCountDaily } = require('../stats-queries');
const { calculatePrivacyScore, fetchPrivacyScoreInputs } = require('../../lib/privacy-score');
const { logSafeError } = require('../lib/safe-log');
const { validDate } = require('../lib/utc-day-range');

// Dependencies will be injected via middleware
let pool;

// Middleware to inject dependencies
router.use((req, res, next) => {
  pool = req.app.locals.pool;
  next();
});

// Fixed identifiers only: never interpolate request input here.
const PRIVACY_STATS_COLUMNS = [
  'total_blocks', 'total_transactions', 'shielded_tx', 'transparent_tx', 'coinbase_tx',
  'mixed_tx', 'fully_shielded_tx', 'shielded_pool_size', 'sprout_pool_size',
  'sapling_pool_size', 'orchard_pool_size', 'ironwood_pool_size', 'transparent_pool_size',
  'chain_supply', 'shielded_percentage', 'privacy_score', 'privacy_score_breakdown',
  'avg_shielded_per_day', 'adoption_trend', 'last_block_scanned', 'updated_at',
];

/**
 * GET /api/privacy-stats
 * Get privacy statistics (from pre-calculated table)
 */
router.get('/api/privacy-stats', async (req, res) => {
  try {
    // Older databases (Crosslink) lack later columns such as
    // ironwood_pool_size, chain_supply and privacy_score_breakdown; read those
    // as NULL instead of failing the whole response.
    const present = new Set((await pool.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'privacy_stats'`
    )).rows.map(row => row.column_name));
    const columns = PRIVACY_STATS_COLUMNS
      .map(name => (present.has(name) ? name : `NULL AS ${name}`))
      .join(', ');
    const statsResult = await pool.query(
      `SELECT ${columns} FROM privacy_stats ORDER BY updated_at DESC LIMIT 1`
    );

    if (statsResult.rows.length === 0) {
      return res.status(503).json({
        error: 'Privacy stats not yet calculated',
        message: 'Please run the calculate-privacy-stats script first',
      });
    }

    const stats = statsResult.rows[0];

    let scoreBreakdown = stats.privacy_score_breakdown || null;
    let currentScore = stats.privacy_score == null ? null : Number(stats.privacy_score);
    let scoreUpdatedAt = stats.updated_at.toISOString();
    let scoreSource = 'snapshot';
    if (!scoreBreakdown) {
      try {
        const rolling = await fetchPrivacyScoreInputs(pool);
        const supplyShieldedPercent = parseInt(stats.chain_supply, 10) > 0
          ? (parseInt(stats.shielded_pool_size, 10) / parseInt(stats.chain_supply, 10)) * 100
          : 0;
        const calculated = calculatePrivacyScore({ ...rolling, supplyShieldedPercent });
        scoreBreakdown = calculated.breakdown;
        currentScore = calculated.total;
        scoreUpdatedAt = new Date().toISOString();
        scoreSource = 'rolling-fallback';
      } catch {
        scoreBreakdown = null;
      }
    }

    // Get daily trends (configurable period for charts)
    const trendDays = req.query.days === 'all' ? null : Math.min(Math.max(parseInt(req.query.days) || 30, 7), 1000);
    const trendsResult = await pool.query(`
      SELECT
        date::text AS date,
        shielded_count,
        transparent_count,
        shielded_percentage,
        pool_size,
        privacy_score
      FROM privacy_trends_daily
      ORDER BY date DESC
      LIMIT $1
    `, [trendDays]);

    // Post-quantum (Bonsai, NU8) transactions, live from the indexer's
    // has_bonsai flag (Rust migration 058's partial index; empty before NU8).
    // Not part of privacy_stats' snapshot: those transactions are also counted
    // there as transparent or mixed.
    const pqResult = await pool.query(`SELECT COUNT(*)::bigint AS n FROM transactions t
      JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
      WHERE t.has_bonsai`).catch(() => null);
    const postQuantumTx = pqResult ? Number(pqResult.rows[0].n) : null;

    // Post-quantum transactions per UTC day for the same dates, from the
    // per-block counts the post-quantum flow job keeps (canonical blocks
    // only). A subset of each day's transparent and shielded counts. null
    // when the source is unavailable; 0 on a day with none.
    const trendDates = trendsResult.rows.map(row => row.date);
    let postQuantumDaily = null;
    if (trendDates.length) {
      const fromSeconds = Math.floor(Date.parse(`${trendDates[trendDates.length - 1]}T00:00:00Z`) / 1000);
      const pqDaily = await pool.query(`
        SELECT (s.block_time - s.block_time % 86400)::bigint AS day, SUM(s.bonsai_txs)::bigint AS txs
        FROM post_quantum_flow_blocks s
        JOIN blocks b ON b.height = s.height AND b.hash = s.block_hash
        WHERE s.block_time >= $1
        GROUP BY 1`, [fromSeconds]).catch(() => null);
      if (pqDaily) {
        postQuantumDaily = new Map(pqDaily.rows.map(r => [new Date(Number(r.day) * 1000).toISOString().slice(0, 10), Number(r.txs)]));
      }
    }

    // The headline and its breakdown must describe the same snapshot.
    // Daily scores belong only to the historical series.

    res.json({
      totals: {
        blocks: parseInt(stats.total_blocks),
        shieldedTx: parseInt(stats.shielded_tx),
        transparentTx: parseInt(stats.transparent_tx),
        coinbaseTx: parseInt(stats.coinbase_tx),
        totalTx: parseInt(stats.total_transactions),
        mixedTx: parseInt(stats.mixed_tx),
        fullyShieldedTx: parseInt(stats.fully_shielded_tx),
        // Live count; a subset of transparentTx + mixedTx, not an extra category.
        postQuantumTx,
      },
      shieldedPool: {
        currentSize: parseInt(stats.shielded_pool_size) / 100000000,
        sprout: parseInt(stats.sprout_pool_size || 0) / 100000000,
        sapling: parseInt(stats.sapling_pool_size || 0) / 100000000,
        orchard: parseInt(stats.orchard_pool_size || 0) / 100000000,
        // null where the database has no Ironwood column (not tracked), not 0.
        ironwood: stats.ironwood_pool_size == null ? null : parseInt(stats.ironwood_pool_size) / 100000000,
        transparent: parseInt(stats.transparent_pool_size || 0) / 100000000,
        chainSupply: parseInt(stats.chain_supply || 0) / 100000000,
      },
      metrics: {
        shieldedPercentage: parseFloat(stats.shielded_percentage),
        privacyScore: currentScore,
        scoreUpdatedAt,
        scoreSource,
        scoreBreakdown,
        scoreVersion: 2,
        avgShieldedPerDay: parseFloat(stats.avg_shielded_per_day),
        adoptionTrend: stats.adoption_trend,
      },
      trends: {
        daily: trendsResult.rows.map(row => ({
          date: row.date,
          shielded: parseInt(row.shielded_count),
          transparent: parseInt(row.transparent_count),
          shieldedPercentage: parseFloat(row.shielded_percentage),
          poolSize: parseInt(row.pool_size) / 100000000, // Convert to ZEC
          privacyScore: parseInt(row.privacy_score) || 0,
          postQuantum: postQuantumDaily ? (postQuantumDaily.get(row.date) ?? 0) : null,
        })),
      },
      lastUpdated: stats.updated_at.toISOString(),
      lastBlockScanned: parseInt(stats.last_block_scanned),
    });
  } catch (error) {
    logSafeError('Error fetching privacy stats:', error);
    res.status(500).json({ error: 'Failed to fetch privacy stats' });
  }
});

function validStatsDate(value) {
  if (typeof value !== 'string' || !validDate(value.slice(0, 10))) return false;
  if (value.length === 10) return true;
  return /^T\d{2}:\d{2}/i.test(value.slice(10)) && Number.isFinite(Date.parse(value));
}

function validateSince(req, res, next) {
  const { since } = req.query;
  if (!since) {
    return res.status(400).json({
      success: false,
      error: 'Missing required parameter: since (e.g., ?since=2024-01-01)',
    });
  }
  if (!validStatsDate(since)) {
    return res.status(400).json({ success: false, error: 'since must be a calendar date (YYYY-MM-DD) or ISO timestamp.' });
  }
  next();
}

/**
 * GET /api/stats/shielded-count
 * Get the count of shielded transactions since a specific date.
 *
 * Query params:
 * - since: Required. ISO date string (e.g., "2024-01-01")
 * - detailed: Optional. If "true", returns full breakdown (slower)
 */
router.get('/api/stats/shielded-count', validateSince, async (req, res) => {
  try {
    const { since, detailed } = req.query;

    let result;
    if (detailed === 'true') {
      result = await getShieldedCountSince(pool, since);
    } else {
      result = await getShieldedCountSimple(pool, since);
    }

    res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    logSafeError('❌ [STATS] Shielded count error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch shielded count',
    });
  }
});

/**
 * GET /api/stats/shielded-daily
 * Get daily shielded transaction counts for a date range.
 *
 * Query params:
 * - since: Required. Start date (ISO format)
 * - until: Optional. End date (defaults to now)
 */
router.get('/api/stats/shielded-daily', validateSince, async (req, res) => {
  try {
    const { since, until } = req.query;

    if (until !== undefined && !validStatsDate(until)) {
      return res.status(400).json({ success: false, error: 'until must be a calendar date (YYYY-MM-DD) or ISO timestamp.' });
    }

    const result = await getShieldedCountDaily(pool, since, until);

    res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    logSafeError('❌ [STATS] Shielded daily error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch shielded daily stats',
    });
  }
});

module.exports = router;
