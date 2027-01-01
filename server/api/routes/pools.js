/**
 * Pool Analytics Routes
 *
 * GET /api/pools/overview   — current pool sizes + 24h/7d/30d deltas
 * GET /api/pools/flows      — daily shield/deshield volume aggregation
 * GET /api/pools/activity   — canonical non-coinbase transaction counts per pool
 * GET /api/pools/turnstile  — deshield UTXO spend status (held vs moved)
 */

const express = require('express');
const { logSafeError } = require('../lib/safe-log');
const { createListCache } = require('../list-cache');
const { bonsaiSupply } = require('../lib/bonsai-supply');
const { valuePoolZat } = require('../lib/lockbox-streams');
const { PERIOD_DAYS, ACTIVITY_SQL, activityWindow, activityRangeWindow, activityResponse } = require('../lib/pool-activity');
const { DayRangeError, addDays, parseDayRange, utcDay, validDate } = require('../lib/utc-day-range');
const router = express.Router();

const disabledListCache = createListCache({ enabled: false });
let pool, redisClient, callZebraRPC;

router.use((req, res, next) => {
  pool = req.app.locals.pool;
  redisClient = req.app.locals.redisClient;
  callZebraRPC = req.app.locals.callZebraRPC;
  next();
});

async function cached(key, ttl, fn, client = redisClient) {
  if (client?.isReady === false) return fn();
  try {
    if (client?.isOpen) {
      const hit = await client.get(key);
      if (hit) return JSON.parse(hit);
    }
  } catch {}
  const data = await fn();
  try {
    const seconds = typeof ttl === 'function' ? ttl(data) : ttl;
    // Never cache a missing result: it would hide data that arrives later.
    if (data != null && client?.isOpen && seconds > 0) await client.setEx(key, seconds, JSON.stringify(data));
  } catch {}
  return data;
}

// Flow windows follow the site's UTC-day standard: the N most recent completed
// UTC days plus today so far, starting at 00:00 UTC. `today` is since 00:00 UTC.
const FLOW_PERIOD_DAYS = { today: 0, '7d': 7, '30d': 30, '90d': 90, '1y': 365 };
function flowWindowStart(period, nowMs = Date.now()) {
  if (period === 'all') return 0;
  const days = Object.hasOwn(FLOW_PERIOD_DAYS, period) ? FLOW_PERIOD_DAYS[period] : 30;
  const todayStart = Math.floor(nowMs / 86_400_000) * 86_400;
  return todayStart - days * 86_400;
}

router.get('/api/pools/activity', async (req, res) => {
  const period = req.query.period === undefined ? '30d' : req.query.period;
  const hasRange = req.query.from !== undefined || req.query.to !== undefined;
  if (Object.keys(req.query).some(key => !['period', 'from', 'to'].includes(key))
      || (hasRange && req.query.period !== undefined)
      || (!hasRange && (typeof period !== 'string' || !Object.hasOwn(PERIOD_DAYS, period)))) {
    return res.status(400).json({ error: 'Use period=7d, 30d, 90d or 1y, or from and to (UTC YYYY-MM-DD).' });
  }
  let window;
  try {
    // Activity counts complete UTC days only, so a custom range ends yesterday at the latest.
    const range = parseDayRange(req.query, { latest: addDays(utcDay(), -1), maxDays: 366 });
    window = range ? activityRangeWindow(range) : activityWindow(period);
  } catch (err) {
    if (err instanceof DayRangeError) return res.status(400).json({ error: err.publicMessage });
    throw err;
  }
  const label = window.period ?? `${window.startDate}..${window.endDate}`;
  try {
    const { pool, redisClient } = req.app.locals;
    const listCache = req.app.locals.listCache || disabledListCache;
    const complete = data => data.sourceHeight !== null && data.coverage.completeDays === window.days
      && data.points.length === window.days;
    // Keep partial windows briefly. With the list cache off, retain the original Redis TTLs.
    const ttl = data => {
      if (data.sourceHeight === null) return 0;
      if (!complete(data)) return 15;
      return listCache.enabled ? 0 : 300;
    };
    const key = `zcash:pools:activity:${listCache.enabled ? 'partial' : 'v1'}:${label}:${window.endDate}`;
    const { value: data } = await listCache.getOrLoad({
      family: 'pool-activity', params: { label, endDate: window.endDate },
      freshTtlSeconds: 300, staleTtlSeconds: 86400, shouldCache: complete,
      load: () => cached(key, ttl, async () => {
        const { rows } = await pool.query(ACTIVITY_SQL, window.params);
        return activityResponse(rows, window);
      }, redisClient),
    });
    if (data.sourceHeight === null) return res.status(503).json({ error: 'Pool activity is not available' });
    return res.json({ success: true, ...data });
  } catch (err) {
    logSafeError('pools/activity error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── GET /api/pools/overview ────────────────────────────────────────────────

router.get('/api/pools/overview', async (req, res) => {
  try {
    const data = await cached('zcash:pools:overview', 300, async () => {
      const current = await pool.query(`
        SELECT sprout_pool_size, sapling_pool_size, orchard_pool_size,
               COALESCE(ironwood_pool_size, 0) AS ironwood_pool_size,
               transparent_pool_size, shielded_pool_size, chain_supply, updated_at
        FROM privacy_stats ORDER BY updated_at DESC LIMIT 1
      `);
      if (!current.rows.length) return null;
      const s = current.rows[0];



      // The lockbox (ZIP 1015/2001 deferred dev fund) and the NSM total
      // (ZIP 233, NU8: burned ZEC returned to future issuance) come from the
      // node's value pools. Null if the node is unreachable.
      let lockbox = null;
      // ZIP 1018 Future Dev and Legal Defense Fund lockbox (NU8), its own
      // value pool. Null when the node is unreachable or does not report it.
      let fdldf = null;
      let nsmBurned = null;
      try {
        const info = await callZebraRPC('getblockchaininfo');
        const lockboxPool = (info?.valuePools || []).find(p => p.id === 'lockbox');
        if (lockboxPool && Number.isSafeInteger(lockboxPool.chainValueZat)) lockbox = lockboxPool.chainValueZat;
        fdldf = valuePoolZat(info?.valuePools, 'fdldf');
        if (Number.isSafeInteger(info?.nsmValueBalance?.chainValueZat)) nsmBurned = info.nsmValueBalance.chainValueZat;
      } catch (err) {
        logSafeError('pools/overview value pools error:', err);
      }

      const deltas = await pool.query(`
        SELECT date,
               sprout_pool_size, sapling_pool_size, orchard_pool_size, ironwood_pool_size,
               transparent_pool_size, pool_size, chain_supply
        FROM privacy_trends_daily
        WHERE date IN (CURRENT_DATE - 1, CURRENT_DATE - 7, CURRENT_DATE - 30)
        ORDER BY date DESC
      `);

      const deltaMap = {};
      for (const r of deltas.rows) {
        const daysAgo = Math.round((Date.now() - new Date(r.date).getTime()) / 86400000);
        const key = daysAgo <= 2 ? '24h' : daysAgo <= 8 ? '7d' : '30d';
        deltaMap[key] = r;
      }

      function computeDeltas(currentZat, field) {
        const result = {};
        for (const [period, row] of Object.entries(deltaMap)) {
          const prev = Number(row[field]) || 0;
          result[period] = prev > 0 ? Number(currentZat) - prev : null;
        }
        return result;
      }

      return {
        current: {
          sprout: Number(s.sprout_pool_size) || 0,
          sapling: Number(s.sapling_pool_size) || 0,
          orchard: Number(s.orchard_pool_size) || 0,
          ironwood: Number(s.ironwood_pool_size) || 0,
          transparent: Number(s.transparent_pool_size) || 0,
          /** Deferred dev fund lockbox, a subset of public (non-shielded) supply. */
          lockbox,
          /** ZIP 1018 FDLDF lockbox (NU8), also issued but not circulating; null when unknown. */
          fdldf,
          /** ZEC removed by the NU8 Network Sustainability Mechanism (ZIP 233). */
          nsmBurned,
          shielded: Number(s.shielded_pool_size) || 0,
          chainSupply: Number(s.chain_supply) || 0,
          updatedAt: s.updated_at,
        },
        deltas: {
          sprout: computeDeltas(s.sprout_pool_size, 'sprout_pool_size'),
          sapling: computeDeltas(s.sapling_pool_size, 'sapling_pool_size'),
          orchard: computeDeltas(s.orchard_pool_size, 'orchard_pool_size'),
          ironwood: computeDeltas(s.ironwood_pool_size, 'ironwood_pool_size'),
          shielded: computeDeltas(s.shielded_pool_size, 'pool_size'),
          transparent: computeDeltas(s.transparent_pool_size, 'transparent_pool_size'),
          chainSupply: computeDeltas(s.chain_supply, 'chain_supply'),
        },
      };
    });

    if (!data) return res.status(503).json({ error: 'Pool data not available' });
    // Post-quantum (Bonsai) coins (NU8), a subset of `transparent`: the node
    // reports no pool of their own. Read per block from the shared figure
    // (lib/bonsai-supply), outside the 5-minute cache, so every view agrees.
    // Null if unavailable.
    let bonsai = null;
    let bonsaiHeight = null;
    try {
      const supply = await bonsaiSupply(pool, req.app.locals.chainTip?.height);
      bonsai = Number(supply.zat);
      bonsaiHeight = supply.height;
    } catch (err) {
      logSafeError('pools/overview bonsai sum error:', err);
    }
    res.json({ success: true, ...data, current: { ...data.current, bonsai, bonsaiHeight } });
  } catch (err) {
    logSafeError('pools/overview error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── GET /api/pools/flows ───────────────────────────────────────────────────

router.get('/api/pools/flows', async (req, res) => {
  try {
    const poolFilter = req.query.pool || 'all';
    const granularity = req.query.granularity || 'daily';
    const format = req.query.format || 'zec'; // 'zec' (default) or 'zatoshi'
    const useZat = format === 'zatoshi';
    const isHourly = granularity === 'hourly';
    let range;
    try {
      if (req.query.period !== undefined && (req.query.from !== undefined || req.query.to !== undefined)) {
        throw new DayRangeError('Use period or from/to, not both');
      }
      range = parseDayRange(req.query, { latest: utcDay(), maxDays: 4000 });
      if (range && isHourly && range.days > 8) throw new DayRangeError('Hourly granularity allows at most 8 days');
    } catch (err) {
      if (err instanceof DayRangeError) return res.status(400).json({ error: err.publicMessage });
      throw err;
    }
    const period = range ? null : (req.query.period || '30d');
    const windowKey = range ? `${range.from}..${range.to}` : period;
    const cacheKey = `zcash:pools:flows:v4:${windowKey}:${poolFilter}:${granularity}:${format}:${Math.floor(Date.now() / 86_400_000)}`;
    const cacheTtl = isHourly ? 120 : 300;

    const data = await cached(cacheKey, cacheTtl, async () => {
      const params = [range ? range.startS : flowWindowStart(period)];
      let poolClause = '';
      let untilClause = '';
      let untilDayClause = '';
      if (range) {
        params.push(range.endS);
        untilClause = ` AND block_time < $${params.length}`;
        untilDayClause = ` AND date < (TO_TIMESTAMP($${params.length}) AT TIME ZONE 'UTC')::date`;
      }
      if (poolFilter !== 'all') {
        params.push(poolFilter);
        poolClause = ` AND pool = $${params.length}`;
      }

      let result;
      if (isHourly) {
        result = await pool.query(`
          SELECT DATE_TRUNC('hour', TO_TIMESTAMP(block_time) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' as bucket,
                 flow_type, pool,
                 SUM(amount_zat) as total_zat, COUNT(*) as tx_count
          FROM shielded_flows
          WHERE block_time >= $1${untilClause}${poolClause}
          GROUP BY bucket, flow_type, pool
          ORDER BY bucket
        `, params);
      } else {
        try {
          result = await pool.query(`
            SELECT date::text AS date, flow_type, pool, total_zat, tx_count
            FROM flow_daily
            WHERE date >= (TO_TIMESTAMP($1) AT TIME ZONE 'UTC')::date${untilDayClause}${poolClause}
            ORDER BY date
          `, params);
        } catch {
          result = await pool.query(`
            SELECT (TO_TIMESTAMP(block_time) AT TIME ZONE 'UTC')::date::text as date, flow_type, pool,
                   SUM(amount_zat) as total_zat, COUNT(*) as tx_count
            FROM shielded_flows
            WHERE block_time >= $1${untilClause}${poolClause}
            GROUP BY date, flow_type, pool
            ORDER BY date
          `, params);
        }
      }

      const byBucket = {};
      for (const r of result.rows) {
        const key = isHourly
          ? new Date(r.bucket).toISOString()
          : r.date;
        if (!byBucket[key]) byBucket[key] = { date: key, shield: 0, deshield: 0, shieldTx: 0, deshieldTx: 0 };
        const amount = useZat ? BigInt(r.total_zat) : Number(r.total_zat) / 1e8;
        if (r.flow_type === 'shield') {
          if (useZat) {
            byBucket[key].shield = (BigInt(byBucket[key].shield) + amount).toString();
          } else {
            byBucket[key].shield += amount;
          }
          byBucket[key].shieldTx += Number(r.tx_count);
        } else {
          if (useZat) {
            byBucket[key].deshield = (BigInt(byBucket[key].deshield) + amount).toString();
          } else {
            byBucket[key].deshield += amount;
          }
          byBucket[key].deshieldTx += Number(r.tx_count);
        }
      }

      const points = Object.values(byBucket).sort((a, b) => a.date.localeCompare(b.date));
      for (const p of points) {
        if (useZat) {
          p.net = (BigInt(p.shield) - BigInt(p.deshield)).toString();
        } else {
          p.net = p.shield - p.deshield;
        }
      }

      return { period, ...(range ? { from: range.from, to: range.to } : {}), pool: poolFilter, granularity, format, points };
    });

    res.json({ success: true, ...data });
  } catch (err) {
    logSafeError('pools/flows error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── GET /api/pools/turnstile ───────────────────────────────────────────────

// Short-circuit: if the materialized view is being rebuilt, avoid hammering
// the DB with expensive fallback queries. Cache the "building" state briefly.
let turnstileViewAvailable = null; // null = unknown, true/false = cached result
let turnstileViewCheckAt = 0;
const VIEW_CHECK_TTL_MS = 30_000; // re-check every 30s

async function isTurnstileViewReady(pg) {
  const now = Date.now();
  if (turnstileViewAvailable !== null && now - turnstileViewCheckAt < VIEW_CHECK_TTL_MS) {
    return turnstileViewAvailable;
  }
  try {
    // Ready once it has rows, or once the refresh job has run: deshields that
    // went only into post-quantum (Bonsai) coins add no turnstile_daily row.
    const r = await pg.query(`SELECT EXISTS (SELECT 1 FROM turnstile_daily)
      OR EXISTS (SELECT 1 FROM indexer_state WHERE key = 'turnstile_last_processed_time') AS ready`);
    turnstileViewAvailable = r.rows[0].ready === true;
  } catch {
    turnstileViewAvailable = false;
  }
  turnstileViewCheckAt = now;
  return turnstileViewAvailable;
}

router.get('/api/pools/turnstile', async (req, res) => {
  try {
    const since = req.query.since || '2020-01-01';
    if (!validDate(since) || since.startsWith('0000-')) {
      return res.status(400).json({ error: 'since must be a calendar date (YYYY-MM-DD).' });
    }

    // Fast-path: if view is rebuilding, return immediately
    const viewReady = await isTurnstileViewReady(pool);
    if (!viewReady) {
      return res.status(503).json({
        success: false,
        error: 'turnstile_daily view is rebuilding',
        status: 'building',
        retryAfter: 60,
      });
    }

    const cacheKey = `zcash:pools:turnstile:v3:${since}`;

    const data = await cached(cacheKey, 600, async () => {
      let summaryResult, timeseriesResult;
      let usedFallback = false;
      try {
        summaryResult = await pool.query(`
          SELECT
            SUM(deshielded_zat) as total_deshielded,
            SUM(held_zat) as total_held,
            COALESCE(SUM(reshielded_zat), 0) as total_reshielded,
            COALESCE(SUM(exchange_zat), 0) as total_exchange,
            COALESCE(SUM(bridge_zat), 0) as total_bridge,
            COALESCE(SUM(transferred_zat), 0) as total_transferred,
            SUM(tx_count) as total_tx
          FROM turnstile_daily
          WHERE date >= $1::date
        `, [since]);

        timeseriesResult = await pool.query(`
          SELECT date::text AS date,
                 SUM(deshielded_zat) as deshielded,
                 SUM(held_zat) as held,
                 COALESCE(SUM(reshielded_zat), 0) as reshielded,
                 COALESCE(SUM(exchange_zat), 0) as exchange,
                 COALESCE(SUM(bridge_zat), 0) as bridge,
                 COALESCE(SUM(transferred_zat), 0) as transferred,
                 SUM(tx_count) as tx_count
          FROM turnstile_daily
          WHERE date >= $1::date
          GROUP BY date
          ORDER BY date
        `, [since]);
      } catch {
        usedFallback = true;
        summaryResult = await pool.query(`
          WITH deshield_outputs AS (
            SELECT sf.txid, txo.vout_index, txo.value
            FROM shielded_flows sf
            JOIN transaction_outputs txo ON txo.txid = sf.txid
            WHERE sf.flow_type = 'deshield'
              AND txo.address LIKE 't%'
              AND sf.block_time >= EXTRACT(EPOCH FROM $1::date)
          )
          SELECT
            SUM(d.value) as total_deshielded,
            SUM(CASE WHEN ti.prev_txid IS NULL THEN d.value ELSE 0 END) as total_held,
            0 as total_reshielded, 0 as total_exchange, 0 as total_bridge, 0 as total_transferred
          FROM deshield_outputs d
          LEFT JOIN transaction_inputs ti ON ti.prev_txid = d.txid AND ti.prev_vout = d.vout_index
        `, [since]);

        timeseriesResult = { rows: [] };
      }

      // Value deshielded straight into post-quantum (Bonsai) coins. turnstile_daily
      // leaves Bonsai outputs out of its legacy buckets, so this is its own bucket
      // (same "pure deshield" rule; reads migration 054's Bonsai index, empty before NU8).
      const pqResult = await pool.query(`
        SELECT (TO_TIMESTAMP(sf.block_time) AT TIME ZONE 'UTC')::date::text AS date, SUM(o.value)::bigint AS zat,
               -- Deshields with no legacy transparent output are not in turnstile_daily's tx_count.
               COUNT(DISTINCT sf.txid) FILTER (WHERE NOT EXISTS (
                 SELECT 1 FROM transaction_outputs lo WHERE lo.txid = sf.txid AND lo.address LIKE 't%'
                   AND lo.script_type IS DISTINCT FROM 'pq_bonsai')) AS pq_only_txs
        FROM transaction_outputs o
        JOIN shielded_flows sf ON sf.txid = o.txid AND sf.flow_type = 'deshield'
        WHERE o.script_type = 'pq_bonsai'
          AND sf.block_time >= EXTRACT(EPOCH FROM $1::date)
          AND NOT EXISTS (SELECT 1 FROM transaction_inputs ti WHERE ti.txid = sf.txid)
        GROUP BY 1
      `, [since]).catch(() => ({ rows: [] }));
      const pqByDate = new Map(pqResult.rows.map(r => [r.date, Number(r.zat) || 0]));
      const totalPostQuantum = [...pqByDate.values()].reduce((a, b) => a + b, 0);
      const pqOnlyTxsByDate = new Map(pqResult.rows.map(r => [r.date, Number(r.pq_only_txs) || 0]));
      const pqOnlyTxs = [...pqOnlyTxsByDate.values()].reduce((a, b) => a + b, 0);

      const summary = summaryResult.rows[0] || {};
      const totalDeshielded = (Number(summary.total_deshielded) || 0) + totalPostQuantum;
      const totalHeld = Number(summary.total_held) || 0;
      const totalReshielded = Number(summary.total_reshielded) || 0;
      const totalExchange = Number(summary.total_exchange) || 0;
      const totalBridge = Number(summary.total_bridge) || 0;
      const totalTransferred = Number(summary.total_transferred) || 0;
      const totalMoved = totalReshielded + totalExchange + totalBridge + totalTransferred;

      const dayKey = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
      const seenDays = new Set();
      const timeseries = timeseriesResult.rows.map(r => {
        const pq = pqByDate.get(dayKey(r.date)) || 0;
        seenDays.add(dayKey(r.date));
        return {
        date: r.date,
        deshielded: (Number(r.deshielded) + pq) / 1e8,
        postQuantum: pq / 1e8,
        held: Number(r.held) / 1e8,
        reshielded: Number(r.reshielded) / 1e8,
        exchange: Number(r.exchange) / 1e8,
        bridge: Number(r.bridge) / 1e8,
        transferred: Number(r.transferred) / 1e8,
        txCount: Number(r.tx_count) + (pqOnlyTxsByDate.get(dayKey(r.date)) || 0),
      };
      });
      // Days whose only deshields went into Bonsai have no turnstile_daily row.
      for (const [date, pq] of pqByDate) {
        if (seenDays.has(date) || usedFallback) continue;
        timeseries.push({ date, deshielded: pq / 1e8, postQuantum: pq / 1e8, held: 0, reshielded: 0, exchange: 0, bridge: 0, transferred: 0, txCount: pqOnlyTxsByDate.get(date) || 0 });
      }
      timeseries.sort((a, b) => (dayKey(a.date) < dayKey(b.date) ? -1 : 1));

      // Fetch last refresh timestamp
      let lastUpdated = null;
      try {
        const stateRow = await pool.query(
          "SELECT updated_at FROM indexer_state WHERE key = 'turnstile_last_processed_time'"
        );
        if (stateRow.rows.length) lastUpdated = stateRow.rows[0].updated_at;
      } catch {}

      return {
        since,
        lastUpdated,
        summary: {
          totalDeshielded: totalDeshielded / 1e8,
          totalHeld: totalHeld / 1e8,
          totalReshielded: totalReshielded / 1e8,
          totalExchange: totalExchange / 1e8,
          totalBridge: totalBridge / 1e8,
          totalTransferred: totalTransferred / 1e8,
          totalMoved: totalMoved / 1e8,
          totalPostQuantum: totalPostQuantum / 1e8,
          postQuantumPercent: totalDeshielded > 0 ? (totalPostQuantum / totalDeshielded) * 100 : 0,
          heldPercent: totalDeshielded > 0 ? (totalHeld / totalDeshielded) * 100 : 0,
          reshieldedPercent: totalDeshielded > 0 ? (totalReshielded / totalDeshielded) * 100 : 0,
          exchangePercent: totalDeshielded > 0 ? (totalExchange / totalDeshielded) * 100 : 0,
          bridgePercent: totalDeshielded > 0 ? (totalBridge / totalDeshielded) * 100 : 0,
          transferredPercent: totalDeshielded > 0 ? (totalTransferred / totalDeshielded) * 100 : 0,
          movedPercent: totalDeshielded > 0 ? (totalMoved / totalDeshielded) * 100 : 0,
          txCount: (Number(summary.total_tx) || 0) + pqOnlyTxs,
        },
        timeseries,
      };
    });

    res.json({ success: true, ...data });
  } catch (err) {
    logSafeError('pools/turnstile error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
module.exports.flowWindowStart = flowWindowStart;
