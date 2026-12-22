#!/usr/bin/env node
/**
 * Sync Cross-Chain Swaps from NEAR Intents
 *
 * Fetches ZEC swap data from the NEAR Intents Explorer API and stores it
 * in PostgreSQL for historical charts, TX linking, and privacy recommendations.
 *
 * Modes:
 *   node sync-crosschain-swaps.js                          # incremental sync (cron, fast path)
 *   node sync-crosschain-swaps.js --backfill               # full historical backfill
 *   node sync-crosschain-swaps.js --heal                   # match missing zec_txid from blockchain data
 *   node sync-crosschain-swaps.js --lookup <deposit_addr>  # query NEAR + DB for a specific swap
 *   node sync-crosschain-swaps.js --seed                   # insert test fixtures (local dev)
 *
 * Cron (every 5 min):
 *   star/5 * * * * cd /root/cipherscan/server/jobs && node sync-crosschain-swaps.js >> /var/log/crosschain-sync.log 2>&1
 */

const path = require('path');
const fs = require('fs');
const { log, loadEnv } = require('../lib/job-utils');
loadEnv(__dirname);

const { getPool, getReadPool } = require('../lib/db-pool');
const { replaceAmountStats } = require('../lib/swap-amount-stats');

const LOCKFILE = path.join(__dirname, '.sync-crosschain.lock');

const pool = getPool({ max: 2, idleTimeoutMillis: 10000, statement_timeout: 30000 });
// Almost every DB access in this file is a tight read-then-write-on-that-read
// loop (checkTxExists → upsert, candidate lookup → matched update, etc.) with
// no explicit transaction wrapping them — each statement auto-commits on its
// own. Routing those individual reads to the replica risks acting on
// momentarily stale data (e.g. missing a transaction that was just indexed
// on the primary a moment ago), which would show up as incorrect/delayed
// match decisions rather than a hard error, so they intentionally stay on
// the primary. updateAmountStats() is the one exception: it's a standalone
// bulk aggregate read (trailing 7d swaps) that runs before its own
// write phase, so it's safe to offload.
const readPool = getReadPool({ max: 2, idleTimeoutMillis: 10000, statement_timeout: 30000 });

process.on('SIGINT', async () => {
  log('SIGINT received — draining pool...');
  await pool.end();
  if (readPool !== pool) await readPool.end();
  process.exit(0);
});
process.on('SIGTERM', async () => {
  log('SIGTERM received — draining pool...');
  await pool.end();
  if (readPool !== pool) await readPool.end();
  process.exit(0);
});

const NEAR_API_BASE = 'https://explorer.near-intents.org/api/v0';
const ONECLICK_API_BASE = 'https://1click.chaindefuser.com/v0';
const API_KEY = process.env.NEAR_INTENTS_API_KEY;
const RATE_LIMIT_MS = 5500;
const MAX_MATCH_ATTEMPTS = 288; // 24h of 5-min retries

const isBackfill = process.argv.includes('--backfill');
const isSeed = process.argv.includes('--seed');
const isHeal = process.argv.includes('--heal');
const isLookup = process.argv.includes('--lookup');
const lookupQuery = process.argv[process.argv.indexOf('--lookup') + 1] || null;

// Populated on startup from the 1Click /v0/tokens endpoint
let TOKEN_MAP = {};


const delay = (ms) => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// NEAR Intents API helpers
// ---------------------------------------------------------------------------

async function nearRequest(endpoint, params = {}) {
  if (!API_KEY) throw new Error('NEAR_INTENTS_API_KEY not set');

  const url = new URL(`${NEAR_API_BASE}${endpoint}`);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  });

  const MAX_RETRIES = 3;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${API_KEY}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(60000),
      });

      if (res.status === 429) {
        log('Rate limited, waiting 10s...');
        await delay(10000);
        return nearRequest(endpoint, params);
      }
      if (!res.ok) {
        // NEAR answers an expired/invalid key with 400 + error.code INVALID_TOKEN;
        // name the code so ops-health can tell it apart from a bad request.
        const code = await Promise.resolve().then(() => res.json()).then(b => b?.error?.code, () => null);
        const tag = /^[A-Z_]{1,40}$/.test(code || '') ? ` ${code}` : '';
        throw new Error(`NEAR API ${res.status}${tag}: ${res.statusText}`);
      }
      return res.json();
    } catch (err) {
      if (attempt < MAX_RETRIES && (err.name === 'TimeoutError' || err.code === 'UND_ERR_ABORTED')) {
        log(`  Timeout on attempt ${attempt}/${MAX_RETRIES}, retrying in 5s...`);
        await delay(5000);
        continue;
      }
      throw err;
    }
  }
}

const EXPLORER_BATCH_SIZE = 1000;

async function fetchSwapBatch(swapDirection, cursor, startTs, endTs) {
  const params = {
    statuses: 'SUCCESS',
    numberOfTransactions: EXPLORER_BATCH_SIZE,
    direction: 'next',
  };
  if (swapDirection === 'inflow') params.toChainId = 'zec';
  else params.fromChainId = 'zec';
  if (startTs) params.startTimestamp = startTs;
  if (endTs) params.endTimestamp = endTs;

  if (cursor) {
    params.lastDepositAddress = cursor.address;
    if (cursor.memo) params.lastDepositMemo = cursor.memo;
  }

  const txs = await nearRequest('/transactions', params);
  if (!Array.isArray(txs)) {
    throw new Error('NEAR API returned an invalid transaction batch');
  }

  const last = txs.at(-1);
  const nextCursor = last?.depositAddress
    ? {
        address: last.depositAddress,
        memo: last.depositMemo || '',
        key: `${last.depositAddress}\u0000${last.depositMemo || ''}`,
      }
    : null;
  const cursorRepeated = nextCursor !== null && nextCursor.key === cursor?.key;

  if (cursorRepeated) {
    log('NEAR Explorer cursor did not advance; stopping before replaying the same batch');
    return { txs: [], nextCursor: null, hasMore: false };
  }

  return {
    txs,
    nextCursor,
    hasMore:
      txs.length === EXPLORER_BATCH_SIZE &&
      nextCursor !== null &&
      !cursorRepeated,
  };
}

// ---------------------------------------------------------------------------
// Token map: assetId → { chain, token }
// Loaded once on startup from the 1Click /v0/tokens API (source of truth)
// ---------------------------------------------------------------------------

async function loadTokenMap() {
  try {
    log('Loading token map from 1Click API...');
    const res = await fetch(`${ONECLICK_API_BASE}/tokens`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    const tokens = await res.json();

    const map = {};
    for (const t of tokens) {
      if (t.assetId && t.blockchain && t.symbol) {
        map[t.assetId] = {
          chain: t.blockchain === 'trx' ? 'tron' : t.blockchain === 'bnb' ? 'bsc' : t.blockchain,
          token: t.symbol.toUpperCase(),
        };
      }
    }

    log(`Loaded ${Object.keys(map).length} tokens into lookup map`);
    return map;
  } catch (e) {
    log(`⚠️ Failed to load token map: ${e.message} — falling back to chain-prefix parsing`);
    return {};
  }
}

function parseChainFromAsset(asset) {
  if (!asset) return { chain: 'unknown', token: 'UNKNOWN' };

  // 1. Exact lookup from the token map (authoritative)
  if (TOKEN_MAP[asset]) return TOKEN_MAP[asset];

  // 2. Fallback: extract chain prefix from nep141 format
  const a = asset.toLowerCase();
  if (a.includes('zec') || a.includes('zcash')) return { chain: 'zec', token: 'ZEC' };

  const m = asset.match(/nep141:([a-zA-Z]+)[\.\-]/);
  if (m && m[1]) {
    const raw = m[1].toLowerCase();
    const chain = raw === 'trx' ? 'tron' : raw === 'bnb' ? 'bsc' : raw;
    return { chain, token: `UNKNOWN_ON_${chain.toUpperCase()}` };
  }

  return { chain: 'other', token: 'OTHER' };
}

// ---------------------------------------------------------------------------
// Transform a NEAR Intents API tx object into a DB row
// ---------------------------------------------------------------------------

function transformSwap(tx, direction) {
  const fromParsed = parseChainFromAsset(tx.originAsset);
  const toParsed = parseChainFromAsset(tx.destinationAsset);

  const originHashes = tx.originChainTxHashes || [];
  const destHashes = tx.destinationChainTxHashes || [];
  const destIsZec = (tx.destinationAsset || '').toLowerCase().includes('zec');
  const originIsZec = (tx.originAsset || '').toLowerCase().includes('zec');

  let zecHashes, otherHashes;
  if (direction === 'inflow') {
    zecHashes = destHashes.length > 0 ? destHashes : (originIsZec ? originHashes : []);
    otherHashes = originHashes;
  } else {
    // For outflows: prefer originChainTxHashes, but for ZEC→ZEC swaps
    // the API often only populates destinationChainTxHashes
    zecHashes = originHashes.length > 0 ? originHashes : (destIsZec ? destHashes : []);
    otherHashes = destHashes;
  }

  const zecTxid = zecHashes.length > 0 ? zecHashes[0] : null;

  const result = {
    deposit_address: tx.depositAddress,
    direction,
    status: tx.status || 'SUCCESS',
    source_chain: direction === 'inflow' ? fromParsed.chain : 'zec',
    source_token: direction === 'inflow' ? fromParsed.token : 'ZEC',
    source_amount: parseFloat(tx.amountInFormatted) || 0,
    source_amount_usd: parseFloat(tx.amountInUsd) || 0,
    source_tx_hashes: direction === 'inflow' ? otherHashes : zecHashes,
    dest_chain: direction === 'inflow' ? 'zec' : toParsed.chain,
    dest_token: direction === 'inflow' ? 'ZEC' : toParsed.token,
    dest_amount: parseFloat(tx.amountOutFormatted) || 0,
    dest_amount_usd: parseFloat(tx.amountOutUsd) || 0,
    dest_tx_hashes: direction === 'inflow' ? zecHashes : otherHashes,
    zec_txid: zecTxid,
    zec_address: null,
    near_tx_hashes: tx.nearTxHashes || [],
    senders: tx.senders || [],
    recipient: tx.recipient || null,
    swap_created_at: tx.createdAt,
    raw_origin_asset: tx.originAsset || null,
    raw_dest_asset: tx.destinationAsset || null,
  };

  // Log suspicious transforms that may indicate misclassification
  const nonZecSide = direction === 'inflow' ? result.source_token : result.dest_token;
  if (nonZecSide === 'UNKNOWN' || nonZecSide.startsWith('UNKNOWN_ON_') || nonZecSide === 'OTHER') {
    log(`⚠ Unclassified token: deposit=${tx.depositAddress} originAsset=${tx.originAsset} destAsset=${tx.destinationAsset} → ${nonZecSide}`);
  }

  return result;
}

// ---------------------------------------------------------------------------
// Upsert swap into DB
// ---------------------------------------------------------------------------

async function upsertSwap(row) {
  const q = `
    INSERT INTO cross_chain_swaps (
      deposit_address, direction, status,
      source_chain, source_token, source_amount, source_amount_usd, source_tx_hashes,
      dest_chain, dest_token, dest_amount, dest_amount_usd, dest_tx_hashes,
      zec_txid, zec_address, near_tx_hashes, senders, recipient,
      matched, match_attempts, swap_created_at,
      raw_origin_asset, raw_dest_asset
    ) VALUES (
      $1, $2, $3,
      $4, $5, $6, $7, $8,
      $9, $10, $11, $12, $13,
      $14, $15, $16, $17, $18,
      $19, 0, $20,
      $21, $22
    )
    ON CONFLICT (deposit_address) DO UPDATE SET
      status = EXCLUDED.status,
      source_tx_hashes = EXCLUDED.source_tx_hashes,
      dest_tx_hashes = EXCLUDED.dest_tx_hashes,
      zec_txid = COALESCE(EXCLUDED.zec_txid, cross_chain_swaps.zec_txid),
      near_tx_hashes = EXCLUDED.near_tx_hashes,
      matched = CASE WHEN cross_chain_swaps.matched THEN true ELSE EXCLUDED.matched END,
      raw_origin_asset = COALESCE(EXCLUDED.raw_origin_asset, cross_chain_swaps.raw_origin_asset),
      raw_dest_asset = COALESCE(EXCLUDED.raw_dest_asset, cross_chain_swaps.raw_dest_asset)
    -- Each run re-reads a 12 hour overlap; unchanged swaps are left alone.
    WHERE (cross_chain_swaps.status, cross_chain_swaps.source_tx_hashes, cross_chain_swaps.dest_tx_hashes,
           cross_chain_swaps.zec_txid, cross_chain_swaps.near_tx_hashes, cross_chain_swaps.matched,
           cross_chain_swaps.raw_origin_asset, cross_chain_swaps.raw_dest_asset)
      IS DISTINCT FROM
          (EXCLUDED.status, EXCLUDED.source_tx_hashes, EXCLUDED.dest_tx_hashes,
           COALESCE(EXCLUDED.zec_txid, cross_chain_swaps.zec_txid), EXCLUDED.near_tx_hashes,
           CASE WHEN cross_chain_swaps.matched THEN true ELSE EXCLUDED.matched END,
           COALESCE(EXCLUDED.raw_origin_asset, cross_chain_swaps.raw_origin_asset),
           COALESCE(EXCLUDED.raw_dest_asset, cross_chain_swaps.raw_dest_asset))
    RETURNING id
  `;

  const matched = row.zec_txid ? await checkTxExists(row.zec_txid) : false;

  const values = [
    row.deposit_address, row.direction, row.status,
    row.source_chain, row.source_token, row.source_amount, row.source_amount_usd, row.source_tx_hashes,
    row.dest_chain, row.dest_token, row.dest_amount, row.dest_amount_usd, row.dest_tx_hashes,
    row.zec_txid, row.zec_address, row.near_tx_hashes, row.senders, row.recipient,
    matched, row.swap_created_at,
    row.raw_origin_asset || null, row.raw_dest_asset || null,
  ];

  return pool.query(q, values);
}

async function checkTxExists(txid) {
  const r = await pool.query('SELECT 1 FROM transactions WHERE txid = $1 LIMIT 1', [txid]);
  return r.rows.length > 0;
}

// ---------------------------------------------------------------------------
// Extract the user's ZEC address from a matched transaction
// For inflows: find the output matching the expected ZEC amount (not the change output)
// For outflows: find the input address that isn't the bridge deposit address
// ---------------------------------------------------------------------------

async function extractZecAddress(txid, direction, expectedZecAmount) {
  try {
    if (direction === 'inflow' || direction === 'in') {
      if (expectedZecAmount && expectedZecAmount > 0) {
        const amountZat = Math.round(expectedZecAmount * 1e8);
        const tolerance = Math.max(Math.round(amountZat * 0.01), 100);
        const { rows } = await pool.query(
          `SELECT address FROM transaction_outputs
           WHERE txid = $1 AND address IS NOT NULL
             AND value BETWEEN $2 AND $3
           LIMIT 1`,
          [txid, amountZat - tolerance, amountZat + tolerance]
        );
        if (rows.length > 0) return rows[0].address;
      }
      const { rows } = await pool.query(
        `SELECT address, value FROM transaction_outputs
         WHERE txid = $1 AND address IS NOT NULL
         ORDER BY value ASC LIMIT 1`,
        [txid]
      );
      return rows.length > 0 ? rows[0].address : null;
    } else {
      const { rows } = await pool.query(
        `SELECT address FROM transaction_inputs
         WHERE txid = $1 AND address IS NOT NULL
         LIMIT 1`,
        [txid]
      );
      return rows.length > 0 ? rows[0].address : null;
    }
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Retry unmatched swaps
// ---------------------------------------------------------------------------

async function retryUnmatched() {
  const { rows } = await pool.query(`
    SELECT id, zec_txid, zec_address, direction, dest_amount, source_amount, dest_tx_hashes, source_tx_hashes
    FROM cross_chain_swaps
    WHERE matched = false AND zec_txid IS NOT NULL AND match_attempts < $1
  `, [MAX_MATCH_ATTEMPTS]);

  if (rows.length === 0) return 0;
  log(`Retrying ${rows.length} unmatched swaps...`);

  let matched = 0;
  for (const row of rows) {
    const exists = await checkTxExists(row.zec_txid);
    if (exists) {
      const expectedZec = row.direction === 'inflow'
        ? parseFloat(row.dest_amount)
        : parseFloat(row.source_amount);
      const zecAddr = await extractZecAddress(row.zec_txid, row.direction, expectedZec);

      await pool.query(
        'UPDATE cross_chain_swaps SET matched = true, zec_address = COALESCE($2, zec_address), match_attempts = match_attempts + 1 WHERE id = $1',
        [row.id, zecAddr]
      );
      matched++;
    } else {
      await pool.query(
        'UPDATE cross_chain_swaps SET match_attempts = match_attempts + 1 WHERE id = $1',
        [row.id]
      );
    }
  }
  log(`Matched ${matched}/${rows.length} previously unmatched swaps`);
  return matched;
}

// ---------------------------------------------------------------------------
// Re-fetch swaps missing zec_txid from the API (bounded recent queue)
// Uses a time-windowed NEAR query matching the unresolved rows' date range
// instead of scanning full history from page 1.
// ---------------------------------------------------------------------------

async function refetchMissingTxids() {
  const REFETCH_WINDOW_DAYS = 7;
  const MAX_ROWS = 100;
  const MAX_PAGES_PER_DIR = 5;

  const { rows: missingStats } = await pool.query(`
    SELECT direction, COUNT(*) as cnt
    FROM cross_chain_swaps
    WHERE zec_txid IS NULL AND status = 'SUCCESS'
    GROUP BY direction
  `);
  const missingByDir = {};
  for (const r of missingStats) missingByDir[r.direction] = parseInt(r.cnt);
  log(`Missing zec_txid totals: inflow=${missingByDir.inflow || 0}, outflow=${missingByDir.outflow || 0}`);

  const { rows } = await pool.query(`
    SELECT deposit_address, direction, swap_created_at
    FROM cross_chain_swaps
    WHERE zec_txid IS NULL AND status = 'SUCCESS'
      AND swap_created_at >= NOW() - INTERVAL '${REFETCH_WINDOW_DAYS} days'
    ORDER BY swap_created_at DESC
    LIMIT $1
  `, [MAX_ROWS]);

  if (rows.length === 0) {
    log(`No recent swaps missing zec_txid (last ${REFETCH_WINDOW_DAYS} days)`);
    return;
  }
  log(`Re-checking ${rows.length} recent swaps missing zec_txid (last ${REFETCH_WINDOW_DAYS}d)...`);

  const depositSet = new Set(rows.map(r => r.deposit_address));
  const directionMap = new Map(rows.map(r => [r.deposit_address, r.direction]));
  const foundInApi = new Set();
  let filled = 0;
  let apiStillEmpty = 0;

  // Build a time window from the oldest unresolved row to now
  const oldestRow = rows[rows.length - 1];
  const startTs = new Date(oldestRow.swap_created_at).toISOString();

  for (const direction of ['inflow', 'outflow']) {
    let batch = 1;
    let cursor = null;
    while (batch <= MAX_PAGES_PER_DIR) {
      try {
        const data = await fetchSwapBatch(direction, cursor, startTs);
        const txs = data.txs;
        if (txs.length === 0) break;

        for (const tx of txs) {
          if (!depositSet.has(tx.depositAddress)) continue;
          foundInApi.add(tx.depositAddress);

          const dir = directionMap.get(tx.depositAddress);
          const zecField = dir === 'inflow' ? 'destinationChainTxHashes' : 'originChainTxHashes';
          const zecHashes = tx[zecField] || [];

          if (zecHashes.length > 0) {
            const zecTxid = zecHashes[0];
            const matched = await checkTxExists(zecTxid);
            await pool.query(
              'UPDATE cross_chain_swaps SET zec_txid = $1, matched = $2 WHERE deposit_address = $3 AND zec_txid IS NULL',
              [zecTxid, matched, tx.depositAddress]
            );
            filled++;
            log(`  FILLED: ${tx.depositAddress.slice(0, 12)}... → zec_txid=${zecTxid.slice(0, 12)}... (matched=${matched})`);
          } else {
            apiStillEmpty++;
          }
        }

        if (!data.hasMore) break;
        cursor = data.nextCursor;
        batch++;
        await delay(RATE_LIMIT_MS);
      } catch (e) {
        log(`  refetch error on ${direction} batch ${batch}: ${e.message}`);
        break;
      }
    }
  }

  const notFoundInApi = rows.length - foundInApi.size;
  log(`Refetch summary: filled=${filled}, API still empty=${apiStillEmpty}, not in API pages=${notFoundInApi}, checked=${rows.length}`);
}

// ---------------------------------------------------------------------------
// Self-heal: find missing zec_txid from our own blockchain data
//
// Strategy 1: Direct address lookup (outflows with t1 deposit_address)
// Strategy 2: Amount + time matching (all remaining swaps)
//   - For outflows: find tx with output value ≈ source_amount within time window
//   - For inflows: find tx with output value ≈ dest_amount within time window
//   - Only accept unique matches (exactly 1 candidate) to avoid false positives
// ---------------------------------------------------------------------------

async function selfHealFromBlockchain() {
  const HEAL_WINDOW_DAYS = 7;
  const MAX_DIRECT_ROWS = 100;
  const BATCH_SIZE = 30;
  const MAX_HEAL_SWAPS = 50;

  log(`Self-healing missing zec_txid from blockchain data (last ${HEAL_WINDOW_DAYS}d)...`);

  let totalFixed = 0;

  // --- Strategy 1: Outflows with t1 deposit_address (direct lookup, recent only) ---
  const { rows: outflowsDirect } = await pool.query(`
    SELECT id, deposit_address, source_amount
    FROM cross_chain_swaps
    WHERE zec_txid IS NULL AND status = 'SUCCESS' AND direction = 'outflow'
      AND deposit_address LIKE 't1%'
      AND swap_created_at >= NOW() - INTERVAL '${HEAL_WINDOW_DAYS} days'
    ORDER BY swap_created_at DESC
    LIMIT $1
  `, [MAX_DIRECT_ROWS]);

  let directFixed = 0;
  for (const row of outflowsDirect) {
    const { rows: txRows } = await pool.query(`
      SELECT DISTINCT o.txid
      FROM transaction_outputs o
      JOIN transactions t ON t.txid = o.txid
      WHERE o.address = $1
      ORDER BY t.block_time DESC
      LIMIT 1
    `, [row.deposit_address]);

    if (txRows.length > 0) {
      const zecAddr = await extractZecAddress(txRows[0].txid, 'outflow', parseFloat(row.source_amount));
      await pool.query(
        'UPDATE cross_chain_swaps SET zec_txid = $1, matched = true, zec_address = COALESCE($3, zec_address) WHERE id = $2',
        [txRows[0].txid, row.id, zecAddr]
      );
      directFixed++;
    }
  }
  log(`  Strategy 1 (direct address): checked ${outflowsDirect.length}, fixed ${directFixed}`);
  totalFixed += directFixed;

  // --- Strategy 2: Amount + time matching (recent unresolved queue) ---
  let offset = 0;
  let amountFixed = 0;
  let ambiguous = 0;
  let noMatch = 0;
  let timeouts = 0;
  let totalProcessed = 0;

  while (totalProcessed < MAX_HEAL_SWAPS) {
    const { rows: batch } = await pool.query(`
      SELECT id, direction, source_amount, dest_amount, swap_created_at
      FROM cross_chain_swaps
      WHERE zec_txid IS NULL AND status = 'SUCCESS'
        AND swap_created_at >= NOW() - INTERVAL '${HEAL_WINDOW_DAYS} days'
      ORDER BY swap_created_at DESC
      LIMIT $1 OFFSET $2
    `, [BATCH_SIZE, offset]);

    if (batch.length === 0) break;

    for (const row of batch) {
      const zecAmount = row.direction === 'outflow'
        ? parseFloat(row.source_amount)
        : parseFloat(row.dest_amount);

      if (!zecAmount || zecAmount <= 0) { noMatch++; continue; }

      const amountZat = Math.round(zecAmount * 1e8);
      const tolerance = Math.max(Math.round(amountZat * 0.005), 1);

      const swapTime = new Date(row.swap_created_at);
      const windowStart = Math.floor((swapTime.getTime() - 2 * 3600 * 1000) / 1000);
      const windowEnd = Math.floor((swapTime.getTime() + 6 * 3600 * 1000) / 1000);

      try {
        const { rows: candidates } = await pool.query(`
          WITH time_window AS (
            SELECT txid FROM transactions
            WHERE block_time BETWEEN $3 AND $4
              AND is_coinbase = false
          )
          SELECT DISTINCT o.txid
          FROM time_window tw
          JOIN transaction_outputs o ON o.txid = tw.txid
          WHERE o.value BETWEEN $1 AND $2
          LIMIT 2
        `, [amountZat - tolerance, amountZat + tolerance, windowStart, windowEnd]);

        if (candidates.length === 1) {
          const zecAddr = await extractZecAddress(candidates[0].txid, row.direction, zecAmount);
          await pool.query(
            'UPDATE cross_chain_swaps SET zec_txid = $1, matched = true, zec_address = COALESCE($3, zec_address) WHERE id = $2',
            [candidates[0].txid, row.id, zecAddr]
          );
          amountFixed++;
        } else if (candidates.length > 1) {
          ambiguous++;
        } else {
          noMatch++;
        }
      } catch (e) {
        if (e.message && e.message.includes('statement timeout')) {
          timeouts++;
        } else {
          log(`  Strategy 2 query error: ${e.message}`);
        }
      }
    }

    totalProcessed += batch.length;
    offset += BATCH_SIZE;
    log(`  Strategy 2 progress: processed ${totalProcessed} swaps (fixed=${amountFixed}, ambiguous=${ambiguous}, no_match=${noMatch}, timeouts=${timeouts})`);
  }

  log(`  Strategy 2 (amount+time): fixed ${amountFixed}, ambiguous ${ambiguous}, no match ${noMatch}, timeouts ${timeouts}`);
  totalFixed += amountFixed;

  log(`Self-heal complete: ${totalFixed} total fixed from blockchain data`);
  return totalFixed;
}

// ---------------------------------------------------------------------------
// Fetch and store swaps (one direction at a time)
// ---------------------------------------------------------------------------

async function syncDirection(direction, startTs, endTs) {
  let batch = 1;
  let cursor = null;
  let total = 0;
  let hasMore = true;
  let missingZecTxid = 0;
  let hasZecTxid = 0;
  let maxCreatedAt = null;

  while (hasMore) {
    const data = await fetchSwapBatch(direction, cursor, startTs, endTs);
    const txs = data.txs;

    if (txs.length === 0) break;

    for (const tx of txs) {
      const row = transformSwap(tx, direction);
      if (row.zec_txid) hasZecTxid++;
      else missingZecTxid++;
      await upsertSwap(row);
      total++;

      if (tx.createdAt) {
        if (!maxCreatedAt || tx.createdAt > maxCreatedAt) {
          maxCreatedAt = tx.createdAt;
        }
      }
    }

    hasMore = data.hasMore;
    cursor = data.nextCursor;

    if (hasMore) {
      log(`  ${direction} batch ${batch} (${total} swaps so far)`);
      batch++;
      await delay(RATE_LIMIT_MS);
    }
  }

  log(`  ${direction}: ${total} synced (${hasZecTxid} with zec_txid, ${missingZecTxid} missing — ${total > 0 ? ((missingZecTxid/total)*100).toFixed(1) : 0}% gap from NEAR API)`);
  return { count: total, maxCreatedAt };
}

// ---------------------------------------------------------------------------
// Backfill zec_address for matched swaps that are missing it
// ---------------------------------------------------------------------------

async function backfillZecAddresses() {
  // Phase 1: fill NULL zec_address
  const { rows: nullRows } = await pool.query(`
    SELECT id, zec_txid, direction, dest_amount, source_amount
    FROM cross_chain_swaps
    WHERE zec_txid IS NOT NULL AND zec_address IS NULL AND matched = true
    LIMIT 2000
  `);

  let fixed = 0;
  if (nullRows.length > 0) {
    log(`Backfilling zec_address for ${nullRows.length} swaps with NULL address...`);
    for (const row of nullRows) {
      const expectedZec = row.direction === 'inflow'
        ? parseFloat(row.dest_amount)
        : parseFloat(row.source_amount);
      const addr = await extractZecAddress(row.zec_txid, row.direction, expectedZec);
      if (addr) {
        await pool.query('UPDATE cross_chain_swaps SET zec_address = $1 WHERE id = $2', [addr, row.id]);
        fixed++;
      }
    }
    log(`  Phase 1: filled ${fixed}/${nullRows.length} NULL addresses`);
  }

  // Phase 2: re-verify existing zec_address values (fix old LIMIT 1 mismatches)
  const { rows: existingRows } = await pool.query(`
    SELECT id, zec_txid, zec_address, direction, dest_amount, source_amount
    FROM cross_chain_swaps
    WHERE zec_txid IS NOT NULL AND zec_address IS NOT NULL AND matched = true
      AND direction = 'inflow'
    LIMIT 5000
  `);

  let corrected = 0;
  if (existingRows.length > 0) {
    log(`Re-verifying zec_address for ${existingRows.length} inflow swaps...`);
    for (const row of existingRows) {
      const expectedZec = parseFloat(row.dest_amount);
      const correctAddr = await extractZecAddress(row.zec_txid, 'inflow', expectedZec);
      if (correctAddr && correctAddr !== row.zec_address) {
        await pool.query('UPDATE cross_chain_swaps SET zec_address = $1 WHERE id = $2', [correctAddr, row.id]);
        corrected++;
      }
    }
    log(`  Phase 2: corrected ${corrected}/${existingRows.length} mismatched addresses`);
  }

  log(`Backfill complete: ${fixed} filled, ${corrected} corrected`);
  return fixed + corrected;
}

// ---------------------------------------------------------------------------
// Update daily amount stats (dynamic clustering on trailing 7d)
// ---------------------------------------------------------------------------

async function updateAmountStats() {
  const today = new Date().toISOString().slice(0, 10);

  // Get trailing 7d swaps grouped by chain/token — standalone bulk read,
  // safe to offload since the write phase below replaces `today` as a whole
  // regardless of exactly which replica snapshot fed it.
  const { rows } = await readPool.query(`
    SELECT source_chain, source_token, source_amount, source_amount_usd
    FROM cross_chain_swaps
    WHERE status = 'SUCCESS'
      AND swap_created_at >= NOW() - INTERVAL '7 days'
      AND direction = 'inflow'
    ORDER BY source_chain, source_token, source_amount
  `);

  if (rows.length === 0) return;

  // Group by chain+token
  const groups = {};
  for (const r of rows) {
    const key = `${r.source_chain}:${r.source_token}`;
    if (!groups[key]) groups[key] = [];
    groups[key].push({ amount: parseFloat(r.source_amount), usd: parseFloat(r.source_amount_usd) || 0 });
  }

  const buckets = Object.entries(groups).flatMap(([key, amounts]) => {
    const [chain, token] = key.split(':');
    return clusterAmounts(amounts).map(c => ({ chain, token, bucket: c.centroid, count: c.count, usd: c.totalUsd }));
  });
  await replaceAmountStats(pool, today, buckets);

  log(`Updated amount stats for ${Object.keys(groups).length} chain/token pairs`);
}

/**
 * Density-based clustering: find natural groups where amounts fall within 5% of each other
 */
function clusterAmounts(amounts) {
  amounts = amounts.filter(a => a.amount > 0);
  if (amounts.length === 0) return [];

  amounts.sort((a, b) => a.amount - b.amount);
  const clusters = [];
  let current = { amounts: [amounts[0]], totalUsd: amounts[0].usd };

  for (let i = 1; i < amounts.length; i++) {
    const prev = current.amounts[current.amounts.length - 1];
    const pct = prev.amount > 0 ? Math.abs(amounts[i].amount - prev.amount) / prev.amount : 1;

    if (pct <= 0.05) {
      current.amounts.push(amounts[i]);
      current.totalUsd += amounts[i].usd;
    } else {
      clusters.push(current);
      current = { amounts: [amounts[i]], totalUsd: amounts[i].usd };
    }
  }
  clusters.push(current);

  // Only keep clusters with >= 3 swaps
  return clusters
    .filter(c => c.amounts.length >= 3)
    .map(c => {
      const rawCentroid = c.amounts.reduce((s, a) => s + a.amount, 0) / c.amounts.length;
      const avgUsd = c.totalUsd / c.amounts.length;
      const unitPrice = rawCentroid > 0 ? avgUsd / rawCentroid : 1;
      // Round so each step ≈ $1-$5
      const decimals = unitPrice >= 10000 ? 5 : unitPrice >= 1000 ? 4 : unitPrice >= 100 ? 3 : unitPrice >= 10 ? 2 : unitPrice >= 1 ? 1 : 0;
      return {
        centroid: parseFloat(rawCentroid.toFixed(decimals)),
        count: c.amounts.length,
        totalUsd: parseFloat(c.totalUsd.toFixed(2)),
      };
    })
    .filter(c => c.centroid > 0)
    .sort((a, b) => b.count - a.count);
}

// ---------------------------------------------------------------------------
// Refresh materialized views used by /api/crosschain/* endpoints
// ---------------------------------------------------------------------------

async function refreshMaterializedViews() {
  const views = [
    'mv_crosschain_summary',
    'mv_crosschain_volume_24h',
    'mv_crosschain_latency',
    'mv_crosschain_trends',
    'mv_crosschain_popular_pairs',
  ];

  for (const view of views) {
    try {
      const exists = await pool.query(
        "SELECT 1 FROM pg_matviews WHERE matviewname = $1", [view]
      );
      if (exists.rows.length === 0) continue;
      await pool.query(`REFRESH MATERIALIZED VIEW CONCURRENTLY ${view}`);
    } catch (e) {
      try {
        await pool.query(`REFRESH MATERIALIZED VIEW ${view}`);
      } catch (e2) {
        log(`  ⚠️ Failed to refresh ${view}: ${e2.message}`);
      }
    }
  }
  log('Materialized views refreshed');
}

// ---------------------------------------------------------------------------
// Lookup: query NEAR by deposit address, show raw + transformed side-by-side
// Usage: node sync-crosschain-swaps.js --lookup <deposit_address_or_search_term>
// ---------------------------------------------------------------------------

async function lookupSwap(query) {
  log(`LOOKUP MODE: searching NEAR API for "${query}"`);

  const raw = await nearRequest('/transactions-pages', {
    search: query,
    perPage: 10,
    page: 1,
  });

  const txs = raw.data || [];
  if (txs.length === 0) {
    log('No results from NEAR API for this query.');
    log('Trying broader search without status filter...');
    const broader = await nearRequest('/transactions-pages', {
      search: query,
      perPage: 10,
      page: 1,
      statuses: 'FAILED,INCOMPLETE_DEPOSIT,PENDING_DEPOSIT,PROCESSING,REFUNDED,SUCCESS',
    });
    const broaderTxs = broader.data || [];
    if (broaderTxs.length === 0) {
      log('Still no results. The deposit address may not exist in the NEAR Intents system.');
      return;
    }
    log(`Found ${broaderTxs.length} result(s) with all statuses:`);
    for (const tx of broaderTxs) {
      dumpSwapComparison(tx);
    }
    return;
  }

  log(`Found ${txs.length} result(s):`);
  for (const tx of txs) {
    dumpSwapComparison(tx);
  }

  // Also check what we have in DB
  const { rows } = await pool.query(
    'SELECT * FROM cross_chain_swaps WHERE deposit_address = $1',
    [query]
  );
  if (rows.length > 0) {
    log('\n--- DB ROW ---');
    for (const r of rows) {
      log(`  id:              ${r.id}`);
      log(`  direction:       ${r.direction}`);
      log(`  status:          ${r.status}`);
      log(`  source:          ${r.source_chain}/${r.source_token} ${r.source_amount}`);
      log(`  dest:            ${r.dest_chain}/${r.dest_token} ${r.dest_amount}`);
      log(`  source_usd:      ${r.source_amount_usd}`);
      log(`  dest_usd:        ${r.dest_amount_usd}`);
      log(`  zec_txid:        ${r.zec_txid || '(null)'}`);
      log(`  matched:         ${r.matched}`);
      log(`  swap_created_at: ${r.swap_created_at}`);
      log(`  indexed_at:      ${r.indexed_at}`);
    }
  } else {
    log(`\n--- DB ROW: NOT FOUND for deposit_address="${query}" ---`);
  }
}

function dumpSwapComparison(tx) {
  const knownFields = new Set([
    'status', 'originAsset', 'destinationAsset', 'originChainTxHashes',
    'destinationChainTxHashes', 'nearTxHashes', 'senders', 'recipient',
    'depositAddress', 'depositMemo', 'amountInFormatted', 'amountOutFormatted',
    'createdAt', 'amountIn', 'amountOut', 'amountInUsd', 'amountOutUsd',
    'intentHashes', 'referral', 'refundTo', 'refundReason', 'refundFee',
    'refundFeeFormatted', 'appFees', 'createdAtTimestamp',
    'depositAddressAndMemo',
  ]);

  log(`\n--- RAW NEAR RECORD: ${tx.depositAddress} ---`);
  log(`  status:                   ${tx.status}`);
  log(`  createdAt:                ${tx.createdAt}`);
  log(`  originAsset:              ${tx.originAsset}`);
  log(`  destinationAsset:         ${tx.destinationAsset}`);
  log(`  amountInFormatted:        ${tx.amountInFormatted}`);
  log(`  amountOutFormatted:       ${tx.amountOutFormatted}`);
  log(`  amountInUsd:              ${tx.amountInUsd}`);
  log(`  amountOutUsd:             ${tx.amountOutUsd}`);
  log(`  originChainTxHashes:      ${JSON.stringify(tx.originChainTxHashes)}`);
  log(`  destinationChainTxHashes: ${JSON.stringify(tx.destinationChainTxHashes)}`);
  log(`  nearTxHashes:             ${JSON.stringify(tx.nearTxHashes)}`);
  log(`  senders:                  ${JSON.stringify(tx.senders)}`);
  log(`  recipient:                ${tx.recipient}`);
  log(`  depositMemo:              ${tx.depositMemo || '(null)'}`);
  log(`  intentHashes:             ${tx.intentHashes || '(null)'}`);

  const extraFields = Object.keys(tx).filter(k => !knownFields.has(k));
  if (extraFields.length > 0) {
    log('  --- EXTRA/NEW FIELDS ---');
    for (const f of extraFields) {
      const val = tx[f];
      log(`  ${f}: ${typeof val === 'object' ? JSON.stringify(val) : val}`);
    }
  }

  // Show what our transform would produce
  const destIsZec = (tx.destinationAsset || '').toLowerCase().includes('zec');
  const originIsZec = (tx.originAsset || '').toLowerCase().includes('zec');
  const inferredDirection = destIsZec ? 'inflow' : (originIsZec ? 'outflow' : 'unknown');

  const transformed = transformSwap(tx, inferredDirection);
  log(`\n  --- OUR TRANSFORM (direction=${inferredDirection}) ---`);
  log(`  source: ${transformed.source_chain}/${transformed.source_token} ${transformed.source_amount}`);
  log(`  dest:   ${transformed.dest_chain}/${transformed.dest_token} ${transformed.dest_amount}`);
  log(`  zec_txid: ${transformed.zec_txid || '(null)'}`);
  log(`  deposit_address: ${transformed.deposit_address}`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  // Prevent overlapping runs — if another instance is running, exit immediately
  if (fs.existsSync(LOCKFILE)) {
    try {
      const lockData = JSON.parse(fs.readFileSync(LOCKFILE, 'utf8'));
      const lockAge = Date.now() - lockData.startedAt;
      // Stale lock (over 2 hours) — remove and proceed
      if (lockAge > 2 * 60 * 60 * 1000) {
        log(`Removing stale lockfile (${Math.round(lockAge / 60000)}min old, pid ${lockData.pid})`);
        fs.unlinkSync(LOCKFILE);
      } else {
        log(`Another instance is running (pid ${lockData.pid}, started ${Math.round(lockAge / 60000)}min ago). Exiting.`);
        process.exit(0);
      }
    } catch {
      fs.unlinkSync(LOCKFILE);
    }
  }

  fs.writeFileSync(LOCKFILE, JSON.stringify({ pid: process.pid, startedAt: Date.now() }));
  const removeLock = () => { try { fs.unlinkSync(LOCKFILE); } catch {} };
  process.on('exit', removeLock);

  log('=== Cross-Chain Swap Sync ===');

  if (!API_KEY && !isSeed) {
    log('NEAR_INTENTS_API_KEY not set, skipping');
    process.exit(0);
  }

  try {
    await pool.query('SELECT 1');
    log('DB connected');
  } catch (e) {
    log(`DB connection failed: ${e.message}`);
    process.exit(1);
  }

  // Load token map from 1Click API (assetId → { chain, token })
  TOKEN_MAP = await loadTokenMap();

  // Lookup mode: query NEAR for a specific swap by deposit address
  if (isLookup) {
    if (!lookupQuery) {
      log('Usage: node sync-crosschain-swaps.js --lookup <deposit_address>');
      await pool.end();
      if (readPool !== pool) await readPool.end();
      return;
    }
    await lookupSwap(lookupQuery);
    await pool.end();
    if (readPool !== pool) await readPool.end();
    return;
  }

  // Seed mode: insert test fixtures
  if (isSeed) {
    await seedTestData();
    await pool.end();
    if (readPool !== pool) await readPool.end();
    return;
  }

  // Heal mode: only run blockchain-based self-healing
  if (isHeal) {
    log('HEAL MODE: matching missing zec_txid from blockchain data');
    await selfHealFromBlockchain();
    await retryUnmatched();
    await backfillZecAddresses();
    await updateAmountStats();
    await refreshMaterializedViews();
    await pool.end();
    if (readPool !== pool) await readPool.end();
    log('=== Heal complete ===');
    return;
  }

  // Get last sync timestamp
  const stateResult = await pool.query(
    "SELECT last_sync_timestamp FROM sync_state WHERE job_name = 'crosschain_swaps'"
  );
  let lastSync = stateResult.rows[0]?.last_sync_timestamp;

  if (isBackfill) {
    log('BACKFILL MODE: fetching historical data in time slices');
    const SLICE_DAYS = 7;
    const MAX_SLICES = 12; // ~84 days back
    const now = new Date();
    let totalBackfilled = 0;

    for (let i = 0; i < MAX_SLICES; i++) {
      const sliceEnd = new Date(now.getTime() - i * SLICE_DAYS * 86400000);
      const sliceStart = new Date(sliceEnd.getTime() - SLICE_DAYS * 86400000);
      const startTs = sliceStart.toISOString();
      const endTs = sliceEnd.toISOString();
      log(`  Slice ${i + 1}/${MAX_SLICES}: ${sliceStart.toISOString().slice(0,10)} → ${sliceEnd.toISOString().slice(0,10)}`);

      const inflowResult = await syncDirection('inflow', startTs, endTs);
      await delay(RATE_LIMIT_MS);
      const outflowResult = await syncDirection('outflow', startTs, endTs);
      await delay(RATE_LIMIT_MS);

      const sliceTotal = inflowResult.count + outflowResult.count;
      totalBackfilled += sliceTotal;
      log(`  Slice ${i + 1} done: ${sliceTotal} swaps`);

      if (sliceTotal === 0) {
        log('  Empty slice — stopping backfill (no older data)');
        break;
      }
    }

    await backfillZecAddresses();
    await updateAmountStats();
    await refreshMaterializedViews();

    const newestTs = await pool.query(
      "SELECT MAX(swap_created_at) AS ts FROM cross_chain_swaps"
    );
    if (newestTs.rows[0]?.ts) {
      await pool.query(`
        INSERT INTO sync_state (job_name, last_sync_timestamp, last_sync_count, updated_at)
        VALUES ('crosschain_swaps', $1, $2, NOW())
        ON CONFLICT (job_name) DO UPDATE SET
          last_sync_timestamp = $1, last_sync_count = $2, updated_at = NOW()
      `, [newestTs.rows[0].ts, totalBackfilled]);
      log(`Watermark advanced to ${newestTs.rows[0].ts}`);
    }

    log(`=== Backfill complete: ${totalBackfilled} total swaps ===`);
    await pool.end();
    if (readPool !== pool) await readPool.end();
    return;
  }

  if (lastSync) {
    // Apply a 12-hour overlap window so late-arriving or status-changing
    // swaps are re-read. Upsert semantics keep this idempotent.
    const OVERLAP_HOURS = 12;
    const overlapDate = new Date(new Date(lastSync).getTime() - OVERLAP_HOURS * 3600 * 1000);
    log(`Incremental sync from ${overlapDate.toISOString()} (watermark ${lastSync} minus ${OVERLAP_HOURS}h overlap)`);
    lastSync = overlapDate.toISOString();
  }

  const startTs = lastSync ? new Date(lastSync).toISOString() : undefined;

  // Fetch inflows
  log('Fetching inflows (other → ZEC)...');
  const inflowResult = await syncDirection('inflow', startTs);
  log(`  ${inflowResult.count} inflows synced`);

  await delay(RATE_LIMIT_MS);

  // Fetch outflows
  log('Fetching outflows (ZEC → other)...');
  const outflowResult = await syncDirection('outflow', startTs);
  log(`  ${outflowResult.count} outflows synced`);

  // Retry unmatched swaps that already have a zec_txid.
  await retryUnmatched();

  // Re-fetch recent swaps missing zec_txid when NEAR later fills hashes.
  if (!isBackfill) {
    await refetchMissingTxids();
  }

  // Backfill zec_address for matched swaps missing it.
  await backfillZecAddresses();

  // Update amount stats
  await updateAmountStats();

  // Refresh materialized views
  await refreshMaterializedViews();

  // Update sync state using the newest upstream createdAt we actually saw,
  // not NOW(). This prevents skipping swaps whose createdAt is earlier than
  // our local clock but later than our previous watermark.
  const totalSynced = inflowResult.count + outflowResult.count;
  const candidates = [inflowResult.maxCreatedAt, outflowResult.maxCreatedAt].filter(Boolean);
  const maxUpstreamTs = candidates.length > 0
    ? candidates.reduce((a, b) => a > b ? a : b)
    : null;

  if (maxUpstreamTs) {
    await pool.query(`
      UPDATE sync_state SET
        last_sync_timestamp = $1::timestamptz,
        last_sync_count = $2,
        updated_at = NOW()
      WHERE job_name = 'crosschain_swaps'
    `, [maxUpstreamTs, totalSynced]);
    log(`Watermark advanced to ${maxUpstreamTs} (upstream max createdAt)`);
  } else {
    await pool.query(`
      UPDATE sync_state SET
        last_sync_count = $1,
        updated_at = NOW()
      WHERE job_name = 'crosschain_swaps'
    `, [totalSynced]);
    log('No new swaps seen, watermark unchanged');
  }

  log(`=== Done. ${totalSynced} swaps synced ===`);
  await pool.end();
  if (readPool !== pool) await readPool.end();
}

// ---------------------------------------------------------------------------
// Seed test data for local/testnet development
// ---------------------------------------------------------------------------

async function seedTestData() {
  log('Seeding test data...');

  const now = Date.now();
  const fixtures = [];

  const chains = ['eth', 'btc', 'sol', 'near'];
  const tokens = { eth: 'USDC', btc: 'BTC', sol: 'USDC', near: 'NEAR' };
  const amounts = [50, 100, 100, 100, 250, 250, 500, 75, 150, 200];

  for (let i = 0; i < 30; i++) {
    const chain = chains[i % chains.length];
    const direction = i % 3 === 0 ? 'outflow' : 'inflow';
    const amt = amounts[i % amounts.length] + (Math.random() * 5 - 2.5);
    const dayOffset = Math.floor(i / 3);

    fixtures.push({
      deposit_address: `seed_${i}_${Date.now()}`,
      direction,
      status: 'SUCCESS',
      source_chain: direction === 'inflow' ? chain : 'zec',
      source_token: direction === 'inflow' ? tokens[chain] : 'ZEC',
      source_amount: parseFloat(amt.toFixed(4)),
      source_amount_usd: parseFloat((amt * (chain === 'btc' ? 60000 : chain === 'eth' ? 3000 : 1)).toFixed(2)),
      source_tx_hashes: [`0xseed${i}source`],
      dest_chain: direction === 'inflow' ? 'zec' : chain,
      dest_token: direction === 'inflow' ? 'ZEC' : tokens[chain],
      dest_amount: parseFloat((amt * 0.995).toFixed(4)),
      dest_amount_usd: parseFloat((amt * 0.995 * (chain === 'btc' ? 60000 : chain === 'eth' ? 3000 : 1)).toFixed(2)),
      dest_tx_hashes: [`0xseed${i}dest`],
      zec_txid: null,
      zec_address: null,
      near_tx_hashes: [`seed${i}near`],
      senders: [`seed_sender_${i}`],
      recipient: `seed_recipient_${i}`,
      swap_created_at: new Date(now - dayOffset * 86400000 - Math.random() * 86400000).toISOString(),
    });
  }

  for (const f of fixtures) {
    await upsertSwap(f);
  }

  await updateAmountStats();
  log(`Seeded ${fixtures.length} test swaps`);
}

main().catch(e => {
  console.error(e);
  pool.end().finally(() => process.exit(1));
});
