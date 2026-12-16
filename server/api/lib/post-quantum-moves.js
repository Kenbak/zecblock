'use strict';

/**
 * Latest moves of value into post-quantum (Bonsai, NU8) coins, for the
 * /quantum feed.
 *
 * Reads the most recent canonical Bonsai transactions (Rust migration 058's
 * partial index on has_bonsai keeps this bounded and free before NU8) and
 * classifies each with lib/post-quantum-flows classifyTransaction, the same
 * rule as the /quantum totals. A move is a transaction that put existing
 * coins into Bonsai: value entering from shielded pools or legacy transparent
 * inputs. Block rewards paid to Bonsai addresses are new coins, not moves,
 * and are left out (on testnet they are most Bonsai transactions), as are
 * Bonsai-to-Bonsai transfers and moves out.
 *
 * For legacy transparent sources, the part moved from addresses whose public
 * key was already on-chain before the block (lib/post-quantum-flow-summary
 * keysExposedBefore) is reported as fromExposedZat, split over the source
 * addresses by what each spent (apportion). Amounts are integer zatoshis as
 * decimal strings.
 */

const { FLOW_COLUMNS, classifyTransaction, apportion } = require('./post-quantum-flows');
const { keysExposedBefore } = require('../../lib/post-quantum-flow-summary');

// Recent Bonsai transactions examined per request; moves are taken from these.
const SCAN = 300;
const MAX_LIMIT = 50;

const MOVES_SQL = `
  WITH recent AS (
    SELECT t.txid, t.block_hash
    FROM transactions t
    JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
    WHERE t.has_bonsai = true AND NOT t.is_coinbase
    ORDER BY t.block_height DESC, t.tx_index DESC
    LIMIT $1
  )
  SELECT ${FLOW_COLUMNS}, t.block_height AS height, COALESCE(t.tx_index, 0) AS tx_index,
         (SELECT COALESCE(json_agg(json_build_object('address', x.address, 'zat', x.zat::text)), '[]'::json)
            FROM (SELECT i.address, SUM(i.value) AS zat FROM transaction_inputs i
                  WHERE i.txid = t.txid AND i.address IS NOT NULL AND i.address NOT LIKE 'tu%'
                  GROUP BY i.address) x) AS legacy_in_by_address
  FROM transactions t
  JOIN recent r ON r.txid = t.txid AND r.block_hash = t.block_hash
  ORDER BY t.block_height DESC, t.tx_index DESC`;

/** Which source supplied most of the value moved in. */
function mainSource(flow) {
  const parts = [['shielded', flow.fromShielded], ['transparent', flow.fromLegacy]]
    .filter(([, zat]) => zat > 0n);
  if (parts.length > 1) return 'mixed';
  return parts[0]?.[0] ?? null;
}

/**
 * Turns classified rows into moves (newest first), at most `limit`.
 * `exposedOf(sources)` answers keysExposedBefore for [{address, height}].
 */
async function buildMoves(rows, limit, exposedOf) {
  const picked = [];
  for (const row of rows) {
    const flow = classifyTransaction(row);
    const zat = flow.fromShielded + flow.fromLegacy;
    if (zat <= 0n) continue;
    picked.push({ row, flow, zat });
    if (picked.length >= limit) break;
  }
  const sources = picked.flatMap(({ row, flow }) => (flow.fromLegacy > 0n ? (row.legacy_in_by_address ?? []) : [])
    .map((s) => ({ address: s.address, height: Number(row.height) })));
  const exposed = sources.length ? await exposedOf(sources) : [];
  let cursor = 0;
  return picked.map(({ row, flow, zat }) => {
    let fromExposed = 0n;
    let sourceAddresses = 0;
    let exposedSourceAddresses = 0;
    if (flow.fromLegacy > 0n) {
      const entries = (row.legacy_in_by_address ?? []).map((s) => ({ zat: BigInt(s.zat) }));
      const shares = apportion(flow.fromLegacy, entries);
      entries.forEach((_, i) => {
        const isExposed = exposed[cursor + i] === true;
        sourceAddresses += 1;
        if (isExposed) { exposedSourceAddresses += 1; fromExposed += shares[i]; }
      });
      cursor += entries.length;
    }
    return {
      txid: row.txid,
      height: Number(row.height),
      time: Number(row.block_time),
      zat: zat.toString(),
      source: mainSource(flow),
      pool: flow.pool,
      fromShieldedZat: flow.fromShielded.toString(),
      fromTransparentZat: flow.fromLegacy.toString(),
      fromExposedZat: fromExposed.toString(),
      sourceAddresses,
      exposedSourceAddresses,
    };
  });
}

async function readBonsaiMoves(pool, { limit = 20 } = {}) {
  const n = Math.min(Math.max(Number(limit) | 0, 1), MAX_LIMIT);
  const { rows } = await pool.query(MOVES_SQL, [SCAN]);
  const moves = await buildMoves(rows, n, (sources) => keysExposedBefore(pool, sources));
  return { moves, scanned: rows.length, scanWindow: SCAN };
}

module.exports = { readBonsaiMoves, buildMoves, MAX_LIMIT, SCAN };
