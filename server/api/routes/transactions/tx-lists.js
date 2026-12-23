/**
 * Transaction list routes — cursor-based pagination for /txs pages.
 */

const express = require('express');
const { bonsaiFlowSql } = require('../../lib/bonsai-sql');
const { FLOW_POOL_IDS } = require('../../../lib/pools');
const { unsummarisedHeights } = require('../../../lib/post-quantum-flow-summary');
const router = express.Router();
const { applyListCacheHeaders } = require('../../list-cache');
const { logSafeError } = require('../../lib/safe-log');
const { queryWithLargeJoinMemory } = require('../../lib/query-memory');

// Exact COUNT(*)s that only feed the page count take 0.7-2 s on mainnet
// (shielded flows, fully shielded, and the shielded/transparent/coinbase
// transaction filters). Each result is reused for 10 minutes per query and
// parameters. After that the previous value is still returned at once while
// one background query refreshes it, so after the first request no visitor
// waits for a count. Bounded: at most COUNT_CACHE_MAX distinct keys.
const COUNT_CACHE_TTL_MS = 10 * 60 * 1000;
const COUNT_CACHE_MAX = 200;
const countCache = new Map();
async function runCount(pool, sql, params, run) {
  const result = await run(pool, sql, params);
  return parseInt(result.rows[0]?.count, 10) || 0;
}
const plainQuery = (pool, sql, params) => pool.query(sql, params);
async function cachedCount(pool, sql, params = [], now = Date.now, run = plainQuery) {
  const key = `${sql}\u0000${JSON.stringify(params)}`;
  const hit = countCache.get(key);
  const store = (value) => {
    if (!countCache.has(key) && countCache.size >= COUNT_CACHE_MAX) countCache.delete(countCache.keys().next().value);
    countCache.set(key, { value, expires: now() + COUNT_CACHE_TTL_MS, refreshing: null });
    return value;
  };
  if (hit && hit.expires > now()) return hit.value;
  if (hit) {
    if (!hit.refreshing) {
      hit.refreshing = runCount(pool, sql, params, run).then(store).catch(() => { hit.refreshing = null; });
    }
    return hit.value;
  }
  return store(await runCount(pool, sql, params, run));
}
const {
  deps,
  isCanonicalIntegerQuery,
  isCanonicalDecimalQuery,
  isKnownQueryValue,
  finiteOrNull,
} = require('./_helpers');

router.get('/api/transactions/list', async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 100);
    const cursor = req.query.cursor ? parseInt(req.query.cursor) : null;
    const cursorIdx = req.query.cursor_idx !== undefined ? parseInt(req.query.cursor_idx) : null;
    const direction = req.query.direction || 'next';
    const typeFilter = req.query.type || 'all'; // all, shielded, transparent, coinbase, bonsai
    // Post-quantum sub-filter (type=bonsai): into, out, within, or shielded
    // (also moves value into or out of a shielded pool).
    const PQ_FLOWS = ['into', 'out', 'within', 'shielded'];
    const pqFlow = typeFilter === 'bonsai' && PQ_FLOWS.includes(req.query.pq_flow) ? req.query.pq_flow : null;
    const isLatest = cursor === null;
    const cacheable = isKnownQueryValue(req.query.pq_flow, PQ_FLOWS) && isCanonicalIntegerQuery(req.query.limit)
      && isCanonicalIntegerQuery(req.query.cursor)
      && isCanonicalIntegerQuery(req.query.cursor_idx)
      && isKnownQueryValue(req.query.direction, ['next', 'prev'])
      && isKnownQueryValue(req.query.type, ['all', 'shielded', 'transparent', 'coinbase', 'bonsai']);

    const outcome = await deps.listCache.getOrLoad({
      family: 'transactions',
      params: {
        limit,
        cursor: finiteOrNull(cursor),
        cursorIdx: isLatest ? null : finiteOrNull(cursorIdx || 0),
        direction: isLatest ? 'next' : (direction === 'prev' ? 'prev' : 'next'),
        type: typeof typeFilter === 'string' ? typeFilter : null,
        pqFlow,
        tipHeight: deps.chainTip.height,
      },
      freshTtlSeconds: isLatest ? 15 : 300,
      staleTtlSeconds: isLatest ? 300 : 3600,
      cacheable,
      shouldCache: (value) => value?.success === true,
      load: async ({ measure }) => {
        // Build type filter
        let typeCondition = '';
        if (typeFilter === 'shielded') {
          typeCondition = 'AND (t.has_sapling = true OR t.has_orchard = true OR t.has_ironwood = true)';
        } else if (typeFilter === 'transparent') {
          // Legacy transparent only: post-quantum (Bonsai) transactions have their own tab.
          typeCondition = 'AND t.has_sapling = false AND t.has_orchard = false AND t.has_ironwood = false AND t.is_coinbase = false AND t.has_bonsai = false';
        } else if (typeFilter === 'coinbase') {
          typeCondition = 'AND t.is_coinbase = true';
        } else if (typeFilter === 'bonsai') {
          // NU8 post-quantum (Bonsai) transactions: the indexer's has_bonsai flag
          // (Rust migration 058, partial index idx_transactions_bonsai_list).
          typeCondition = 'AND t.has_bonsai = true';
        }

        // Post-quantum direction: the flow summary's per-transaction rows
        // (migration 059), plus a live check of the few blocks it has not
        // reached. pqFlow and the heights are whitelisted/integers, so they
        // are written into the SQL rather than shifting every placeholder.
        let pqCount = null;
        if (pqFlow) {
          const flowMatch = pqFlow === 'shielded' ? 'f.with_shielded' : `f.flow = '${pqFlow}'`;
          const liveMatch = pqFlow === 'shielded'
            ? '(COALESCE(t.value_balance_sapling, 0) <> 0 OR COALESCE(t.value_balance_orchard, 0) <> 0 OR COALESCE(t.value_balance_ironwood, 0) <> 0)'
            : `${bonsaiFlowSql('t')} = '${pqFlow}'`;
          const pending = await measure('db_pq_summary', () => unsummarisedHeights(deps.pool));
          if (pending) {
            const tail = pending.length ? `ARRAY[${pending.map((h) => Number(h) | 0).join(',')}]::int[]` : null;
            typeCondition = `AND t.has_bonsai = true AND (EXISTS (SELECT 1 FROM post_quantum_tx_flows f
                WHERE f.txid = t.txid AND f.block_hash = t.block_hash AND ${flowMatch})
              ${tail ? `OR (t.block_height = ANY(${tail}) AND ${liveMatch})` : ''})`;
            const { rows } = await measure('db_count', () => deps.pool.query(`
              SELECT (SELECT COUNT(*) FROM post_quantum_tx_flows f
                      JOIN blocks b ON b.height = f.height AND b.hash = f.block_hash
                      WHERE ${flowMatch})
                   + ${tail ? `(SELECT COUNT(*) FROM transactions t
                      JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
                      WHERE t.block_height = ANY(${tail}) AND t.has_bonsai = true AND ${liveMatch})` : '0'} AS count`));
            pqCount = Number(rows[0]?.count || 0);
          } else {
            typeCondition = `AND t.has_bonsai = true AND ${liveMatch}`;
          }
        }

        // Keep the unfiltered total as a fast planner estimate. Filtered counts use
        // the same canonical identity join as the returned rows.
        const total = pqCount ?? await measure('db_count', async () => {
          if (typeFilter === 'all') {
            const countResult = await deps.pool.query(
              `SELECT reltuples::bigint AS count FROM pg_class WHERE relname = 'transactions'`
            );
            return parseInt(countResult.rows[0]?.count) || 0;
          }
          return cachedCount(deps.pool,
            `SELECT COUNT(*) as count
             FROM transactions t
             JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
             WHERE true ${typeCondition}`, [], Date.now, queryWithLargeJoinMemory);
        });

        const txCols = `t.txid, t.block_height, t.block_hash, t.block_time, t.tx_index,
                    t.size, t.vin_count, t.vout_count,
                    t.has_sapling, t.has_orchard, t.has_ironwood, t.has_sprout,
                    t.is_coinbase, t.value_balance,
                    t.value_balance_sapling, t.value_balance_orchard, t.value_balance_ironwood,
                    t.ironwood_actions, t.flow_type,
                    t.fee, t.total_input, t.total_output, t.has_bonsai`;
        // The Bonsai direction is computed for the page's rows only, outside the
        // LIMIT: inline, the planner can turn its EXISTS probes into hashed
        // subplans over every Bonsai output and input (2.5 s per page at 370k).
        const page = (inner, order) => `SELECT p.*,
            CASE WHEN p.has_bonsai THEN ${bonsaiFlowSql('p')} END AS bonsai_flow
          FROM (${inner}) p ORDER BY ${order}`;
        const result = await measure('db_rows', async () => {
          if (cursor === null) {
            return deps.pool.query(
              page(`SELECT ${txCols}
               FROM transactions t
               WHERE true ${typeCondition}
               ORDER BY t.block_height DESC, t.tx_index DESC
               LIMIT $1`, 'p.block_height DESC, p.tx_index DESC'),
              [limit]
            );
          }
          if (direction === 'prev') {
            const previous = await deps.pool.query(
              page(`SELECT ${txCols}
               FROM transactions t
               WHERE (t.block_height > $1 OR (t.block_height = $1 AND t.tx_index > $2)) ${typeCondition}
               ORDER BY t.block_height ASC, t.tx_index ASC
               LIMIT $3`, 'p.block_height ASC, p.tx_index ASC'),
              [cursor, cursorIdx || 0, limit]
            );
            previous.rows.reverse();
            return previous;
          }
          return deps.pool.query(
            page(`SELECT ${txCols}
             FROM transactions t
             WHERE (t.block_height < $1 OR (t.block_height = $1 AND t.tx_index < $2)) ${typeCondition}
             ORDER BY t.block_height DESC, t.tx_index DESC
             LIMIT $3`, 'p.block_height DESC, p.tx_index DESC'),
            [cursor, cursorIdx || 0, limit]
          );
        });

        const rows = result.rows;
        const totalPages = Math.ceil(total / limit);

        // Compute cursors from first/last rows
        const first = rows[0];
        const last = rows[rows.length - 1];

        return {
          success: true,
          transactions: rows,
          pagination: {
            total,
            totalPages,
            limit,
            hasNext: rows.length === limit,
            hasPrev: cursor !== null,
            nextCursor: last ? parseInt(last.block_height) : null,
            nextCursorIdx: last ? (last.tx_index ?? 0) : null,
            prevCursor: first ? parseInt(first.block_height) : null,
            prevCursorIdx: first ? (first.tx_index ?? 0) : null,
          },
        };
      },
    });

    applyListCacheHeaders(res, outcome);
    res.json(outcome.value);
  } catch (error) {
    logSafeError('Error fetching transactions list:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch transactions' });
  }
});

router.get('/api/shielded/list', async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 100);
    const cursor = req.query.cursor ? parseInt(req.query.cursor) : null;
    const fullyShielded = req.query.flow_type === 'fully_shielded';
    const cursorId = fullyShielded ? (req.query.cursor_id || null) : (req.query.cursor_id ? parseInt(req.query.cursor_id) : null);
    const cursorTxid = typeof req.query.cursor_txid === 'string' && /^[a-f0-9]{64}$/.test(req.query.cursor_txid) ? req.query.cursor_txid : '';
    if (fullyShielded && cursor !== null && cursorId !== null && (typeof cursorId !== 'string' || !/^[a-f0-9]{64}$/.test(cursorId))) {
      return res.status(400).json({ error: 'Invalid transaction cursor.' });
    }
    const direction = req.query.direction || 'next';
    const flowType = req.query.flow_type || 'all'; // all, shield, deshield, fully_shielded
    const poolFilter = req.query.pool || 'all'; // all, sapling, orchard, ironwood, mixed
    const minZec = parseFloat(req.query.min_zec) || 0;
    // pq=1: only flows whose transparent side is post-quantum (Bonsai) coins.
    const pqSide = req.query.pq === '1';
    const isLatest = cursor === null;
    const cacheable = isCanonicalIntegerQuery(req.query.limit)
      && isKnownQueryValue(req.query.pq, ['1'])
      && isCanonicalIntegerQuery(req.query.cursor)
      && (fullyShielded || isCanonicalIntegerQuery(req.query.cursor_id))
      && (req.query.cursor_txid === undefined || cursorTxid !== '')
      && isKnownQueryValue(req.query.direction, ['next', 'prev'])
      && isKnownQueryValue(req.query.flow_type, ['all', 'shield', 'deshield', 'fully_shielded'])
      && isKnownQueryValue(req.query.pool, ['all', ...FLOW_POOL_IDS, 'mixed'])
      && isCanonicalDecimalQuery(req.query.min_zec);

    const outcome = await deps.listCache.getOrLoad({
      family: 'shielded-flows',
      params: {
        limit,
        cursor: finiteOrNull(cursor),
        cursorId: isLatest ? null : (fullyShielded ? cursorId : finiteOrNull(cursorId || 0)),
        cursorTxid: isLatest ? null : cursorTxid,
        direction: isLatest ? 'next' : (direction === 'prev' ? 'prev' : 'next'),
        flowType: typeof flowType === 'string' ? flowType : null,
        pool: typeof poolFilter === 'string' ? poolFilter : null,
        minZec: finiteOrNull(minZec),
        pq: pqSide,
        tipHeight: deps.chainTip.height,
      },
      freshTtlSeconds: isLatest ? 15 : 300,
      staleTtlSeconds: isLatest ? 300 : 3600,
      cacheable,
      shouldCache: (value) => value?.success === true,
      load: async ({ measure }) => measure('db', async () => {

        // A fully shielded transaction has no transparent side, so no Bonsai one.
        if (flowType === 'fully_shielded' && pqSide) {
          return { success: true, flows: [], pagination: { total: 0, totalPages: 0, limit, hasNext: false, hasPrev: cursor !== null, nextCursor: null, nextCursorId: null, prevCursor: null, prevCursorId: null } };
        }

        // Fully shielded txs live in `transactions`, not `shielded_flows`
        if (flowType === 'fully_shielded') {
      const conditions = [
        't.vin_count = 0',
        't.vout_count = 0',
        't.is_coinbase = false',
        '(t.has_sapling = true OR t.has_orchard = true OR t.has_ironwood = true)',
      ];
      const params = [];
      let paramIdx = 1;

      if (poolFilter === 'orchard') conditions.push('t.has_orchard = true');
      else if (poolFilter === 'sapling') conditions.push('t.has_sapling = true');
      else if (poolFilter === 'ironwood') conditions.push('t.has_ironwood = true');

      if (minZec > 0) {
        conditions.push(`t.fee >= $${paramIdx++}`);
        params.push(Math.round(minZec * 1e8));
      }

      const whereBase = 'WHERE ' + conditions.join(' AND ');

      // Estimate count from pg_class for unfiltered, exact count for filtered
      const total = await cachedCount(deps.pool, `SELECT COUNT(*) as count FROM transactions t ${whereBase}`, params);

      let result;
      const selectCols = `t.txid, t.block_height, t.block_time, t.has_sapling, t.has_orchard, t.has_ironwood,
        t.orchard_actions, t.ironwood_actions, t.sapling_spend_count, t.sapling_output_count, t.fee`;

      if (cursor === null) {
        result = await deps.pool.query(
          `SELECT ${selectCols} FROM transactions t ${whereBase}
           ORDER BY t.block_time DESC, t.txid DESC
           LIMIT $${paramIdx}`,
          [...params, limit]
        );
      } else if (direction === 'prev') {
        const cursorCond = `(t.block_time > $${paramIdx} OR (t.block_time = $${paramIdx} AND t.txid > $${paramIdx + 1}))`;
        result = await deps.pool.query(
          `SELECT ${selectCols} FROM transactions t ${whereBase} AND ${cursorCond}
           ORDER BY t.block_time ASC, t.txid ASC
           LIMIT $${paramIdx + 2}`,
          [...params, cursor, cursorId || '', limit]
        );
        result.rows.reverse();
      } else {
        const cursorCond = `(t.block_time < $${paramIdx} OR (t.block_time = $${paramIdx} AND t.txid < $${paramIdx + 1}))`;
        result = await deps.pool.query(
          `SELECT ${selectCols} FROM transactions t ${whereBase} AND ${cursorCond}
           ORDER BY t.block_time DESC, t.txid DESC
           LIMIT $${paramIdx + 2}`,
          [...params, cursor, cursorId || '', limit]
        );
      }

      const rows = result.rows;
      const totalPages = Math.ceil(total / limit);
      const first = rows[0];
      const last = rows[rows.length - 1];

      // Determine pool for each tx
      const resolvePool = (r) => {
        if (r.has_ironwood) return 'ironwood';
        if (r.has_orchard) return 'orchard';
        if (r.has_sapling) return 'sapling';
        return 'unknown';
      };

      return {
        success: true,
        flows: rows.map((r, i) => ({
          id: i,
          txid: r.txid,
          blockHeight: parseInt(r.block_height),
          blockTime: parseInt(r.block_time),
          flowType: 'fully_shielded',
          amountZec: null,
          pool: resolvePool(r),
          actions: parseInt(r.orchard_actions || 0) + parseInt(r.ironwood_actions || 0) + parseInt(r.sapling_spend_count || 0) + parseInt(r.sapling_output_count || 0),
          addresses: [],
        })),
        pagination: {
          total,
          totalPages,
          limit,
          hasNext: rows.length === limit,
          hasPrev: cursor !== null,
          nextCursor: last ? parseInt(last.block_time) : null,
          nextCursorId: last ? last.txid : null,
          prevCursor: first ? parseInt(first.block_time) : null,
          prevCursorId: first ? first.txid : null,
        },
      };
    }

    // "All" merges shielded_flows + fully-shielded txs via UNION
    // "shield"/"deshield" only query shielded_flows
    const isAllView = flowType === 'all';

    const conditions = [];
    const params = [];
    let paramIdx = 1;

    if (!isAllView) {
      conditions.push(`sf.flow_type = $${paramIdx++}`);
      params.push(flowType);
    }
    if (poolFilter !== 'all') {
      conditions.push(`sf.pool = $${paramIdx++}`);
      params.push(poolFilter);
    }
    if (minZec > 0) {
      conditions.push(`sf.amount_zat >= $${paramIdx++}`);
      params.push(Math.round(minZec * 1e8));
    }
    if (pqSide) conditions.push('t.has_bonsai = true');

    const whereBase = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

    const canonicalFlowJoin = `FROM shielded_flows sf
      JOIN transactions t ON t.txid = sf.txid AND t.block_height = sf.block_height`;

    // For "All" with no pool/amount filters, use fast estimate
    let total;
    if (isAllView && conditions.length === 0) {
      const [flowCount, fsCount] = await Promise.all([
        deps.pool.query(`SELECT reltuples::bigint AS count FROM pg_class WHERE relname = 'shielded_flows'`),
        cachedCount(deps.pool, `SELECT COUNT(*) as count FROM transactions t WHERE t.vin_count = 0 AND t.vout_count = 0 AND t.is_coinbase = false AND (t.has_sapling = true OR t.has_orchard = true OR t.has_ironwood = true)`),
      ]);
      total = (parseInt(flowCount.rows[0]?.count) || 0) + fsCount;
    } else if (conditions.length === 0) {
      const countResult = await deps.pool.query(
        `SELECT reltuples::bigint AS count FROM pg_class WHERE relname = 'shielded_flows'`
      );
      total = parseInt(countResult.rows[0]?.count) || 0;
    } else {
      total = await cachedCount(deps.pool, `SELECT COUNT(*) as count ${canonicalFlowJoin} ${whereBase}`, params);
    }

    // Paging reads newest-first (oldest-first for "prev") and flips at the end.
    const prev = cursor !== null && direction === 'prev';
    const dir = prev ? 'ASC' : 'DESC';
    const cmp = prev ? '>' : '<';
    const flowCols = `sf.id, sf.txid, sf.block_height, sf.block_time,
        sf.flow_type, sf.amount_zat, sf.pool, sf.transparent_addresses`;

    // One page of canonical flows. PostgreSQL badly underestimates how many
    // flows survive the "still in the canonical chain" join (1 of ~2.7 million
    // on mainnet), so for a plain join it reads and sorts every flow (3-5 s).
    // Instead, read a bounded window in time order (idx_shielded_flows_time),
    // drop non-canonical rows, and keep `limit`. A window that cannot
    // fill the page (end of the list, a long reorg run, or the selective
    // Bonsai filter) falls back to the exact join, so results never change.
    const canonicalTx = pqSide
      ? 't.txid = sf.txid AND t.block_height = sf.block_height AND t.has_bonsai = true'
      : 't.txid = sf.txid AND t.block_height = sf.block_height';
    const sfConditions = conditions.filter((c) => !c.startsWith('t.'));
    const flowsPage = async () => {
      const where = [...sfConditions];
      const pageParams = [...params];
      if (cursor !== null) {
        where.push(`(sf.block_time, sf.id) ${cmp} ($${pageParams.length + 1}, $${pageParams.length + 2})`);
        pageParams.push(cursor, cursorId || 0);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const window = Math.min(limit * 4, 400);
      const fast = await deps.pool.query(
        `WITH candidates AS MATERIALIZED (
           SELECT ${flowCols} FROM shielded_flows sf ${whereSql}
           ORDER BY sf.block_time ${dir}, sf.id ${dir}
           LIMIT $${pageParams.length + 1})
         SELECT sf.*, (SELECT count(*) FROM candidates) AS window_rows
         FROM candidates sf
         WHERE EXISTS (SELECT 1 FROM transactions t WHERE ${canonicalTx})
         ORDER BY sf.block_time ${dir}, sf.id ${dir}
         LIMIT $${pageParams.length + 2}`,
        [...pageParams, window, limit]
      );
      const windowRows = fast.rows.length ? Number(fast.rows[0].window_rows) : window;
      if (fast.rows.length === limit || windowRows < window) {
        return fast.rows.map(({ window_rows: _w, ...row }) => row);
      }
      const exact = await deps.pool.query(
        `SELECT ${flowCols} FROM shielded_flows sf
         JOIN transactions t ON ${canonicalTx}
         ${whereSql}
         ORDER BY sf.block_time ${dir}, sf.id ${dir}
         LIMIT $${pageParams.length + 1}`,
        [...pageParams, limit]
      );
      return exact.rows;
    };

    let pageRows;
    if (isAllView && poolFilter === 'all' && minZec === 0 && !pqSide) {
      // "All": flows plus fully shielded transactions. Each side reads its own
      // page; the newest `limit` of both is always within those two pages.
      const fullyParams = cursor === null ? [limit] : [limit, cursor, cursorId || 0, cursorTxid];
      const fullyAfter = cursor === null ? '' : `AND (t.block_time, 0, t.txid) ${cmp} ($2, $3, $4)`;
      const [flows, fully] = await Promise.all([
        flowsPage(),
        deps.pool.query(
          `SELECT 0 as id, t.txid, t.block_height, t.block_time,
             'fully_shielded' as flow_type, NULL as amount_zat,
             CASE WHEN t.has_ironwood THEN 'ironwood' WHEN t.has_orchard THEN 'orchard' ELSE 'sapling' END as pool,
             ARRAY[]::text[] as transparent_addresses
           FROM transactions t
           WHERE t.vin_count = 0 AND t.vout_count = 0 AND t.is_coinbase = false
             AND (t.has_sapling = true OR t.has_orchard = true OR t.has_ironwood = true)
             ${fullyAfter}
           ORDER BY t.block_time ${dir}, t.txid ${dir}
           LIMIT $1`,
          fullyParams
        ),
      ]);
      const sign = prev ? 1 : -1;
      pageRows = [...flows, ...fully.rows].sort((a, b) => (
        sign * (Number(a.block_time) - Number(b.block_time))
        || sign * (Number(a.id) - Number(b.id))
        || sign * String(a.txid).localeCompare(String(b.txid))
      )).slice(0, limit);
    } else {
      // Shield/deshield, pool, amount or Bonsai filters: flows only.
      pageRows = await flowsPage();
    }
    if (prev) pageRows.reverse();
    const result = { rows: pageRows };

    const rows = result.rows;
    const totalPages = Math.ceil(total / limit);
    const first = rows[0];
    const last = rows[rows.length - 1];

    return {
      success: true,
      flows: rows.map(r => ({
        id: r.id,
        txid: r.txid,
        blockHeight: parseInt(r.block_height),
        blockTime: parseInt(r.block_time),
        flowType: r.flow_type,
        amountZec: r.amount_zat != null ? parseInt(r.amount_zat) / 1e8 : null,
        pool: r.pool,
        addresses: r.transparent_addresses || [],
      })),
      pagination: {
        total,
        totalPages,
        limit,
        hasNext: rows.length === limit,
        hasPrev: cursor !== null,
        nextCursor: last ? parseInt(last.block_time) : null,
        nextCursorId: last ? last.id : null,
        prevCursor: first ? parseInt(first.block_time) : null,
        prevCursorId: first ? first.id : null,
      },
    };
      }),
    });

    applyListCacheHeaders(res, outcome);
    res.json(outcome.value);
  } catch (error) {
    logSafeError('Error fetching shielded flows list:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch shielded flows' });
  }
});

module.exports = router;
module.exports._cachedCount = cachedCount;
module.exports._countCache = countCache;
