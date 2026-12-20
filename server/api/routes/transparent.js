/**
 * Transparent Address Routes — Quantum Exposure (Project 11)
 *
 * Endpoints for identifying transparent public-key exposures.
 * Used by Project 11's Quantum RISQ List.
 *
 * - GET /api/transparent/exposed — paginated list of exposed addresses
 * - GET /api/transparent/exposed/summary — aggregate stats
 *
 * Canonical exposure metadata is written by cipherscan-rust to
 * transparent_key_exposures. Reusable address balances and addressless direct
 * P2PK/bare-multisig UTXOs are deliberately reported separately.
 */

const { warmTipKeyed } = require('../lib/block-warmers');
const express = require('express');
const router = express.Router();
const { validate } = require('../validation');
const { applyListCacheHeaders, createListCache } = require('../list-cache');
const { parseSafeListPagination, offsetExceededError } = require('../lib/pagination');
const { logSafeError } = require('../lib/safe-log');
const { bonsaiSupply, bonsaiTopAddresses } = require('../lib/bonsai-supply');

const disabledListCache = createListCache({ enabled: false });

// Deep offset requests on the balance-sorted view walk and discard rows on
// a table that can grow large. The address-sorted view already supports a
// cursor (?sort=address&cursor=<lastAddress>) with no such cost, so deep
// clients on the default (balance) sort are pointed at it instead of being
// served an expensive scan.
const MAX_EXPOSED_OFFSET = 100_000;

let pool;
let listCache;
let chainTip;
let blockWarmers;

router.use((req, res, next) => {
  pool = req.app.locals.pool;
  listCache = req.app.locals.listCache || disabledListCache;
  chainTip = req.app.locals.chainTip || { height: 0, hash: '' };
  blockWarmers = req.app.locals.blockWarmers;
  next();
});

function isCanonicalIntegerQuery(value) {
  if (value === undefined) return true;
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return false;
  return Number.isSafeInteger(Number.parseInt(value, 10));
}

/**
 * GET /api/transparent/exposed
 *
 * Returns paginated list of transparent addresses with exposed public keys.
 * Supports both offset-based and cursor-based pagination.
 */
router.get('/api/transparent/exposed', validate('exposedAddresses'), async (req, res) => {
  try {
    const cursor = req.query.cursor || null;
    const sort = req.query.sort || 'balance';
    const minBalance = Math.max(parseInt(req.query.min_balance) || 0, 0);

    const { limit, offset, requestedOffset, offsetExceeded } = parseSafeListPagination(req.query, {
      defaultLimit: 100,
      maxLimit: 1000,
      maxOffset: MAX_EXPOSED_OFFSET,
    });

    // The address-sorted cursor path never issues an OFFSET, so it has no
    // depth limit to enforce here — only the balance-sorted (default) path
    // needs the cap, and it gets a pointer to the cursor alternative.
    if (offsetExceeded && !(sort === 'address' && cursor)) {
      return res.status(400).json(offsetExceededError({
        requestedOffset,
        maxOffset: MAX_EXPOSED_OFFSET,
        cursorHint: 'Use sort=address&cursor=<last address from the previous page> for deep pagination.',
      }));
    }

    const cacheable = isCanonicalIntegerQuery(req.query.limit)
      && isCanonicalIntegerQuery(req.query.offset)
      && isCanonicalIntegerQuery(req.query.min_balance);

    const cached = await listCache.getOrLoad({
      family: 'transparent-exposed',
      params: { limit, offset, cursor, sort, minBalance, tipHeight: chainTip.height },
      freshTtlSeconds: 300,
      staleTtlSeconds: 1800,
      cacheable,
      shouldCache: (value) => value?.success === true,
      load: async ({ measure }) => {
        let listResult;
        let countResult;

        // A reusable address is exposed either by spending one of its own
        // outputs or because the same public key appeared directly in a P2PK
        // or bare-multisig script. The latter is an analytical relationship;
        // direct output value is never added to the reusable address balance.
        // Post-quantum (Bonsai) addresses (tu…) reveal a hash-based key when
        // they spend, which is not a quantum exposure, so they are excluded.
        const canonicalExposureFilter = `a.address NOT LIKE 'tu%' AND (
                a.total_sent > 0
                OR EXISTS (
                  SELECT 1
                  FROM transparent_key_exposures e
                  WHERE e.derived_address = a.address
                )
              )`;
        const exposureExpr = `CASE
                WHEN a.total_sent > 0 THEN 'spent'
                ELSE 'public_key_disclosed'
              END`;
        const scriptTypeExpr = `CASE
                WHEN a.address LIKE 't3%' OR a.address LIKE 't2%' THEN 'scripthash'
                ELSE 'pubkeyhash'
              END`;

        if (sort === 'address' && cursor) {
          [listResult, countResult] = await measure('db_exposed', () => Promise.all([
            pool.query(
              `SELECT a.address, a.balance, a.total_sent, a.last_seen,
                ${exposureExpr} AS exposure_reason,
                ${scriptTypeExpr} AS script_type,
                l.label, l.category, l.logo_url
              FROM addresses a
              LEFT JOIN address_labels l ON l.address = a.address
              WHERE a.balance > $1
                AND a.address > $2
                AND ${canonicalExposureFilter}
              ORDER BY a.address ASC
              LIMIT $3`,
              [minBalance, cursor, limit]
            ),
            pool.query(
              `SELECT COUNT(*)
               FROM addresses a
               WHERE a.balance > $1
                 AND ${canonicalExposureFilter}`,
              [minBalance]
            ),
          ]));
        } else {
          [listResult, countResult] = await measure('db_exposed', () => Promise.all([
            pool.query(
              `SELECT a.address, a.balance, a.total_sent, a.last_seen,
                ${exposureExpr} AS exposure_reason,
                ${scriptTypeExpr} AS script_type,
                l.label, l.category, l.logo_url
              FROM addresses a
              LEFT JOIN address_labels l ON l.address = a.address
              WHERE a.balance > $1
                AND ${canonicalExposureFilter}
              ORDER BY a.balance DESC
              LIMIT $2 OFFSET $3`,
              [minBalance, limit, offset]
            ),
            pool.query(
              `SELECT COUNT(*)
               FROM addresses a
               WHERE a.balance > $1
                 AND ${canonicalExposureFilter}`,
              [minBalance]
            ),
          ]));
        }

        const total = parseInt(countResult.rows[0].count);
        const rows = listResult.rows;
        const lastAddress = rows.length > 0 ? rows[rows.length - 1].address : null;

        return {
          success: true,
          addresses: rows.map((row) => ({
            address: row.address,
            balance: parseInt(row.balance),
            balance_zec: parseFloat(row.balance) / 1e8,
            script_type: row.script_type,
            exposure_reason: row.exposure_reason,
            // Unix seconds of the address's latest activity; null when unknown.
            last_seen: row.last_seen == null ? null : Number(row.last_seen),
            label: row.label ?? null,
            category: row.category ?? null,
            logo_url: row.logo_url ?? null,
          })),
          pagination: {
            total,
            limit,
            offset: sort === 'address' && cursor ? null : offset,
            hasNext: sort === 'address' && cursor
              ? rows.length === limit
              : offset + limit < total,
            hasPrev: sort === 'address' && cursor
              ? true
              : offset > 0,
            next_cursor: lastAddress,
          },
          coverage: {
            listed: 'reusable_address_balances',
            directAddressless: 'reported_by_summary',
          },
        };
      },
    });

    applyListCacheHeaders(res, cached);
    res.json(cached.value);
  } catch (error) {
    logSafeError('Error fetching exposed addresses:', error);
    res.status(500).json({ error: 'Failed to fetch exposed addresses' });
  }
});

/**
 * GET /api/transparent/exposed/summary
 *
 * Returns aggregate stats about quantum-exposed transparent addresses.
 */
router.get('/api/transparent/exposed/summary', async (req, res) => {
  try {
    const cacheOptions = {
      family: 'transparent-exposed-summary',
      params: { tipHeight: chainTip.height },
      freshTtlSeconds: 300,
      staleTtlSeconds: 1800,
      cacheable: true,
      shouldCache: (value) => value?.success === true,
      load: async ({ measure }) => {
        const [addressResult, directResult, bonsaiResult, bonsaiTop] = await measure('db_summary', () => Promise.all([
          pool.query(
            `SELECT COUNT(*) AS total_addresses,
                    COALESCE(SUM(a.balance), 0) AS total_balance
             FROM addresses a
             WHERE a.balance > 0
               AND a.address NOT LIKE 'tu%'
               AND (
                 a.total_sent > 0
                 OR EXISTS (
                   SELECT 1
                   FROM transparent_key_exposures e
                   WHERE e.derived_address = a.address
                 )
               )`
          ),
          pool.query(
            `WITH direct_outputs AS (
               SELECT txid, vout_index,
                      CASE
                        WHEN BOOL_OR(script_type = 'multisig') THEN 'multisig'
                        ELSE 'pubkey'
                      END AS script_type,
                      COUNT(*) AS exposed_key_count
               FROM transparent_key_exposures
               WHERE script_type IN ('pubkey', 'multisig')
               GROUP BY txid, vout_index
             ),
             unspent_direct AS (
               SELECT d.txid, d.vout_index, d.script_type, d.exposed_key_count, o.value
               FROM direct_outputs d
               JOIN transaction_outputs o
                 ON o.txid = d.txid AND o.vout_index = d.vout_index
               WHERE o.address IS NULL
                 AND NOT EXISTS (
                   SELECT 1
                   FROM transaction_inputs i
                   WHERE i.prev_txid = d.txid AND i.prev_vout = d.vout_index
                 )
             )
             SELECT COUNT(*) AS output_count,
                    COALESCE(SUM(exposed_key_count), 0) AS exposed_key_count,
                    COALESCE(SUM(value), 0) AS total_balance,
                    COUNT(*) FILTER (WHERE script_type = 'pubkey') AS p2pk_output_count,
                    COALESCE(SUM(value) FILTER (WHERE script_type = 'pubkey'), 0) AS p2pk_balance,
                    COUNT(*) FILTER (WHERE script_type = 'multisig') AS multisig_output_count,
                    COALESCE(SUM(value) FILTER (WHERE script_type = 'multisig'), 0) AS multisig_balance
             FROM unspent_direct`
          ),
          // Post-quantum (Bonsai) coins, NU8: transparent and public, but locked
          // to a hash-based key, so never part of the exposure above. The same
          // per-block figure every endpoint reports (lib/bonsai-supply).
          bonsaiSupply(pool, chainTip.height),
          // Its ten largest addresses, for the concentration figure.
          bonsaiTopAddresses(pool),
        ]));

        const { total_addresses, total_balance } = addressResult.rows[0];
        const direct = directResult.rows[0];
        const reusableBalance = parseInt(total_balance);
        const directBalance = parseInt(direct.total_balance);

        return {
          success: true,
          total_addresses: parseInt(total_addresses),
          total_balance: reusableBalance,
          total_balance_zec: parseFloat(total_balance) / 1e8,
          directAddressless: {
            output_count: parseInt(direct.output_count),
            exposed_key_count: parseInt(direct.exposed_key_count),
            total_balance: directBalance,
            total_balance_zec: directBalance / 1e8,
            p2pk_output_count: parseInt(direct.p2pk_output_count),
            p2pk_balance: parseInt(direct.p2pk_balance),
            multisig_output_count: parseInt(direct.multisig_output_count),
            multisig_balance: parseInt(direct.multisig_balance),
          },
          bonsai: {
            output_count: bonsaiResult.outputs,
            address_count: bonsaiResult.addresses,
            total_balance: bonsaiResult.zat,
            top_addresses: bonsaiTop,
          },
          combined_total_balance: reusableBalance + directBalance,
          combined_total_balance_zec: (reusableBalance + directBalance) / 1e8,
          coverage: {
            reusableAddressBalances: 'canonical_exposed_addresses',
            directAddressless: 'unspent_p2pk_and_bare_multisig_outputs',
            mutuallyExclusive: true,
            bonsai: 'unspent_pq_bonsai_outputs',
          },
          last_updated: new Date().toISOString(),
        };
      },
    };
    warmTipKeyed(blockWarmers, listCache, cacheOptions);
    const cached = await listCache.getOrLoad(cacheOptions);

    applyListCacheHeaders(res, cached);
    res.json(cached.value);
  } catch (error) {
    logSafeError('Error fetching exposed summary:', error);
    res.status(500).json({ error: 'Failed to fetch exposed address summary' });
  }
});

module.exports = router;
