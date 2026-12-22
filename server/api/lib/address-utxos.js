'use strict';

/**
 * Unspent transparent outputs (UTXOs) of one transparent address.
 *
 * Authority: canonical `transaction_outputs` rows with `spent = false`. The
 * Rust indexer writes outputs only inside the same database transaction as
 * their block (never from the mempool), deletes outputs and transactions of
 * orphaned or evicted blocks, and clears spend marks set by removed spenders
 * in that same transaction, so the table only describes the confirmed
 * canonical chain (the same authority as the address balance, which is
 * rebuilt from `address_transactions` in that transaction). Totals therefore
 * need no join; each listed row is still joined to `transactions` for height
 * and coinbase, and a row without a canonical transaction at or below the
 * snapshot tip fails closed instead of being listed or silently dropped.
 *
 * Basis: confirmed only. Mempool spends and mempool outputs are not reflected.
 *
 * Order: (txid, vout) ascending, by keyset. With the partial index
 * idx_tx_outputs_unspent_by_address (address, txid, vout_index) INCLUDE (value)
 * WHERE spent = false AND address IS NOT NULL, a page reads LIMIT+1 index
 * entries and the totals are an index-only aggregate. Without it (not yet
 * built, or an invalid CONCURRENTLY build) the same results come from the
 * address index, more slowly.
 *
 * The page, count and sum are read in one repeatable-read snapshot together
 * with the chain tip and the address summary. The sum must equal the summary
 * balance; a mismatch fails closed instead of handing a wallet an output set
 * we know is wrong.
 */

const { createHash } = require('node:crypto');
const { measureRequestTiming } = require('../request-timing-context');
const { transparentAddressScript } = require('./zcash-address');

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;
const MAX_CURSOR_LENGTH = 512;
const CURSOR_VERSION = 2;
// Rust migration 064. Optional: see TIP_SQL and utxoPageSql.
const UNSPENT_INDEX = 'idx_tx_outputs_unspent_by_address';
// Below the v1 internal dispatch deadline (8 s) and the pool's 15 s ceiling.
const STATEMENT_TIMEOUT_MS = 6000;

class AddressUtxoError extends Error {
  constructor(message, code, status = 400) {
    super(message);
    this.publicMessage = message;
    this.code = code;
    this.status = status;
  }
}

function addressTag(address) {
  return createHash('sha256').update(address).digest('base64url').slice(0, 16);
}

function parseLimit(raw) {
  // validate() hands over a coerced integer; direct callers pass query text.
  if (typeof raw === 'number') raw = String(raw);
  if (raw === undefined) return DEFAULT_LIMIT;
  if (typeof raw !== 'string' || !/^[1-9][0-9]{0,3}$/.test(raw) || Number(raw) > MAX_LIMIT) {
    throw new AddressUtxoError(`limit must be an integer from 1 to ${MAX_LIMIT}`, 'UTXO_LIMIT_INVALID');
  }
  return Number(raw);
}

function encodeCursor(address, row) {
  const payload = {
    v: CURSOR_VERSION,
    a: addressTag(address),
    t: row.txid,
    o: Number(row.vout_index),
  };
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

/**
 * Cursors are positions in the (txid, vout) ascending order. They carry no
 * authority: any position is a valid place to resume, so they are not signed,
 * only bound to the address and checked for shape. Version 1 cursors (the
 * newest-first order shipped first) are rejected with their own message.
 */
function decodeCursor(raw, address) {
  if (raw === undefined) return null;
  const invalid = () => new AddressUtxoError('cursor is invalid for this address', 'UTXO_CURSOR_INVALID');
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(raw)) throw invalid();
  let cursor;
  try {
    cursor = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)) throw invalid();
  if (cursor.v === 1) {
    throw new AddressUtxoError(
      'cursor is from an earlier version of this endpoint, which used a different order; request the first page again without a cursor',
      'UTXO_CURSOR_INVALID',
    );
  }
  const keys = ['v', 'a', 't', 'o'];
  if (Object.keys(cursor).length !== keys.length || !keys.every(k => Object.hasOwn(cursor, k))
      || cursor.v !== CURSOR_VERSION || cursor.a !== addressTag(address)
      || !Number.isSafeInteger(cursor.o) || cursor.o < 0 || cursor.o > 2_147_483_647
      || typeof cursor.t !== 'string' || !/^[0-9a-f]{64}$/.test(cursor.t)) {
    throw invalid();
  }
  return { txid: cursor.t, vout: cursor.o };
}

/**
 * Snapshot tip, and whether the unspent partial index is usable. A failed
 * CREATE INDEX CONCURRENTLY leaves an invalid index that the planner ignores;
 * it counts as absent. Unqualified names resolve through search_path, so
 * fixtures with temporary tables see their own index.
 */
const TIP_SQL = `SELECT b.height, b.hash,
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_index i
      WHERE i.indexrelid = to_regclass('${UNSPENT_INDEX}')
        AND i.indrelid = to_regclass('transaction_outputs')
        AND i.indisvalid AND i.indisready
    ) AS has_unspent_index
  FROM blocks b ORDER BY b.height DESC LIMIT 1`;

/**
 * Count and sum of the whole unspent set. With the partial index this is an
 * index-only scan of the address's entries (value is INCLUDEd); no join.
 */
const TOTALS_SQL = `SELECT COUNT(*)::text AS total_count, COALESCE(SUM(value), 0)::text AS total_value
  FROM transaction_outputs
  WHERE address = $1 AND address IS NOT NULL AND spent = false`;

/**
 * One page: LIMIT+1 rows after the cursor in (txid, vout) order, then only
 * those rows are joined to transactions. There is no "cursor IS NULL OR ..."
 * branch, which would demote the cursor from an index condition to a filter.
 *
 * indexed: the partial index returns the rows in order from the cursor, so a
 * page is a short range scan.
 *
 * Without it, the primary key (txid, vout_index) also yields this order, and
 * the planner may walk it filtering for the address. For an address whose
 * many indexed outputs are nearly all spent it expects a match every few rows
 * and can walk the whole table instead. The candidates are therefore
 * materialized from the address index first and sorted: the same result as
 * the indexed plan, at the cost of reading every unspent output of the address.
 */
function utxoPageSql({ address, cursor, limit, indexed }) {
  const after = cursor ? 'AND (o.txid, o.vout_index) > ($3::text, $4::integer)' : '';
  const select = `SELECT o.txid, o.vout_index, o.value, o.script_pubkey, o.script_type
        FROM transaction_outputs o
        WHERE o.address = $1 AND o.address IS NOT NULL AND o.spent = false ${after}`;
  const ctes = indexed
    ? `page AS (
        ${select}
        ORDER BY o.txid, o.vout_index
        LIMIT $2
      )`
    : `candidates AS MATERIALIZED (
        ${select}
      ),
      page AS (
        SELECT * FROM candidates c
        ORDER BY c.txid, c.vout_index
        LIMIT $2
      )`;
  return {
    sql: `WITH ${ctes}
      SELECT page.txid, page.vout_index, page.value::text AS value, page.script_pubkey, page.script_type,
             t.block_height, t.is_coinbase IS TRUE AS is_coinbase
      FROM page
      LEFT JOIN transactions t ON t.txid = page.txid
      ORDER BY page.txid, page.vout_index`,
    params: cursor ? [address, limit + 1, cursor.txid, cursor.vout] : [address, limit + 1],
  };
}

function scriptPubKeyHex(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(value)) return null;
  return value.toLowerCase();
}

/**
 * The stored script when the indexer kept one. Otherwise, for a standard
 * P2PKH/P2SH output whose script type matches the address kind, the script
 * the address encodes (76a914{hash160}88ac or a914{hash160}87). Anything
 * else stays null: no script is guessed for another output type.
 */
function outputScript(row, addressScript) {
  const stored = scriptPubKeyHex(row.script_pubkey);
  if (stored) return { scriptPubKey: stored, scriptPubKeySource: 'stored' };
  if (addressScript && row.script_type === addressScript.scriptType) {
    return { scriptPubKey: addressScript.scriptPubKey, scriptPubKeySource: 'derived' };
  }
  return { scriptPubKey: null, scriptPubKeySource: null };
}

/**
 * @param {{ connect: () => Promise<{query: Function, release: Function}> }} pool
 * @param {{ address: string, limit: number, cursor: object|null }} request
 */
async function readAddressUtxos(pool, { address, limit, cursor }) {
  const client = await pool.connect();
  const query = (sql, params) => measureRequestTiming('database', () => client.query(sql, params));
  try {
    await query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    const { rows: tipRows } = await query(TIP_SQL);
    if (!tipRows.length) throw new AddressUtxoError('Unspent outputs are temporarily unavailable', 'UTXO_UNAVAILABLE', 503);
    const tip = { height: Number(tipRows[0].height), hash: tipRows[0].hash };
    const indexed = tipRows[0].has_unspent_index === true;

    const { rows: summaryRows } = await query('SELECT balance::text AS balance FROM addresses WHERE address = $1', [address]);
    const balance = summaryRows.length ? BigInt(summaryRows[0].balance) : 0n;

    const { rows: [totals] } = await query(TOTALS_SQL, [address]);
    const page = utxoPageSql({ address, cursor, limit, indexed });
    const { rows } = await query(page.sql, page.params);
    await query('COMMIT');

    const totalValue = BigInt(totals.total_value);
    // A listed row must belong to a canonical transaction at or below the
    // snapshot tip. The indexer guarantees this; if it ever stops holding,
    // fail closed rather than list or silently drop an output.
    const orphanRow = rows.some(row => row.block_height === null || Number(row.block_height) > tip.height);
    if (totalValue !== balance || orphanRow) {
      // Never log the address; the code is enough to find the class of failure.
      console.error('Address UTXO consistency check failed');
      throw new AddressUtxoError('Unspent outputs are being updated. Retry shortly.', 'UTXO_INCONSISTENT', 503);
    }

    const addressScript = transparentAddressScript(address);
    const hasNext = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    return {
      basis: 'confirmed',
      snapshotHeight: tip.height,
      snapshotHash: tip.hash,
      totalCount: Number(totals.total_count),
      totalValueZat: totalValue.toString(),
      utxos: pageRows.map(row => ({
        txid: row.txid,
        vout: Number(row.vout_index),
        valueZat: String(row.value),
        height: Number(row.block_height),
        confirmations: tip.height - Number(row.block_height) + 1,
        coinbase: row.is_coinbase === true,
        ...outputScript(row, addressScript),
      })),
      pagination: {
        limit,
        hasNext,
        nextCursor: hasNext ? encodeCursor(address, pageRows.at(-1)) : null,
      },
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error?.code === '57014') {
      throw new AddressUtxoError(
        'This address has too many outputs to list within the time limit.',
        'UTXO_SET_TOO_LARGE',
        503,
      );
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  AddressUtxoError,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  STATEMENT_TIMEOUT_MS,
  TIP_SQL,
  TOTALS_SQL,
  UNSPENT_INDEX,
  decodeCursor,
  encodeCursor,
  outputScript,
  parseLimit,
  readAddressUtxos,
  utxoPageSql,
};
