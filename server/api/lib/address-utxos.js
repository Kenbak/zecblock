'use strict';

/**
 * Unspent transparent outputs (UTXOs) of one transparent address.
 *
 * Authority: canonical `transaction_outputs` rows with `spent = false`, joined
 * to `transactions` for height. The indexer deletes outputs and transactions of
 * orphaned blocks and clears spend marks set by orphaned spenders inside the
 * same database transaction as a reorg, so these tables only describe the
 * canonical chain (the same authority as the address balance, which is rebuilt
 * from `address_transactions` in that transaction).
 *
 * Basis: confirmed only. Mempool spends and mempool outputs are not reflected.
 *
 * The listed set, its count and its sum are read in one repeatable-read
 * snapshot together with the chain tip and the address summary. The sum must
 * equal the summary balance; a mismatch fails closed instead of handing a
 * wallet an output set we know is wrong.
 */

const { createHash } = require('node:crypto');
const { measureRequestTiming } = require('../request-timing-context');
const { transparentAddressScript } = require('./zcash-address');

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;
const MAX_CURSOR_LENGTH = 512;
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
  if (raw === undefined) return DEFAULT_LIMIT;
  if (typeof raw !== 'string' || !/^[1-9][0-9]{0,3}$/.test(raw) || Number(raw) > MAX_LIMIT) {
    throw new AddressUtxoError(`limit must be an integer from 1 to ${MAX_LIMIT}`, 'UTXO_LIMIT_INVALID');
  }
  return Number(raw);
}

function encodeCursor(address, row) {
  const payload = {
    v: 1,
    a: addressTag(address),
    h: Number(row.block_height),
    i: Number(row.tx_index),
    t: row.txid,
    o: Number(row.vout_index),
  };
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

/**
 * Cursors are positions in the (height, txIndex, txid, vout) order, newest
 * first. They carry no authority: any position is a valid place to resume, so
 * they are not signed, only bound to the address and checked for shape.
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
  const keys = ['v', 'a', 'h', 'i', 't', 'o'];
  const isIndex = value => Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647;
  if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)
      || Object.keys(cursor).length !== keys.length || !keys.every(k => Object.hasOwn(cursor, k))
      || cursor.v !== 1 || cursor.a !== addressTag(address)
      || !isIndex(cursor.h) || !isIndex(cursor.i) || !isIndex(cursor.o)
      || typeof cursor.t !== 'string' || !/^[0-9a-f]{64}$/.test(cursor.t)) {
    throw invalid();
  }
  return { height: cursor.h, txIndex: cursor.i, txid: cursor.t, vout: cursor.o };
}

/**
 * One statement: the whole unspent set is materialized once (count and sum
 * need all of it), and the requested page is cut from it by keyset.
 */
function utxoPageSql({ address, tipHeight, cursor, limit }) {
  return {
    sql: `WITH unspent AS MATERIALIZED (
        SELECT o.txid, o.vout_index, o.value, o.script_pubkey, o.script_type,
               t.block_height, COALESCE(t.tx_index, 0) AS tx_index,
               t.is_coinbase IS TRUE AS is_coinbase
        FROM transaction_outputs o
        JOIN transactions t ON t.txid = o.txid
        WHERE o.address = $1 AND o.spent = false AND t.block_height <= $2
      ),
      totals AS (
        SELECT COUNT(*)::bigint AS total_count, COALESCE(SUM(value), 0)::numeric AS total_value
        FROM unspent
      )
      SELECT totals.total_count::text AS total_count, totals.total_value::text AS total_value,
             page.txid, page.vout_index, page.value::text AS value, page.script_pubkey, page.script_type,
             page.block_height, page.tx_index, page.is_coinbase
      FROM totals
      LEFT JOIN LATERAL (
        SELECT * FROM unspent u
        WHERE $3::bigint IS NULL
           OR (u.block_height, u.tx_index, u.txid, u.vout_index) < ($3::bigint, $4::integer, $5::text, $6::integer)
        ORDER BY u.block_height DESC, u.tx_index DESC, u.txid DESC, u.vout_index DESC
        LIMIT $7
      ) page ON true
      ORDER BY page.block_height DESC, page.tx_index DESC, page.txid DESC, page.vout_index DESC`,
    params: [
      address,
      tipHeight,
      cursor ? cursor.height : null,
      cursor ? cursor.txIndex : null,
      cursor ? cursor.txid : null,
      cursor ? cursor.vout : null,
      limit + 1,
    ],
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
    const { rows: tipRows } = await query('SELECT height, hash FROM blocks ORDER BY height DESC LIMIT 1');
    if (!tipRows.length) throw new AddressUtxoError('Unspent outputs are temporarily unavailable', 'UTXO_UNAVAILABLE', 503);
    const tip = { height: Number(tipRows[0].height), hash: tipRows[0].hash };

    const { rows: summaryRows } = await query('SELECT balance::text AS balance FROM addresses WHERE address = $1', [address]);
    const balance = summaryRows.length ? BigInt(summaryRows[0].balance) : 0n;

    const page = utxoPageSql({ address, tipHeight: tip.height, cursor, limit });
    const { rows } = await query(page.sql, page.params);
    await query('COMMIT');

    const totals = rows[0];
    const totalValue = BigInt(totals.total_value);
    if (totalValue !== balance) {
      // Never log the address; the code is enough to find the class of failure.
      console.error('Address UTXO consistency check failed');
      throw new AddressUtxoError('Unspent outputs are being updated. Retry shortly.', 'UTXO_INCONSISTENT', 503);
    }

    const addressScript = transparentAddressScript(address);
    const outputs = rows.filter(row => row.txid !== null);
    const hasNext = outputs.length > limit;
    const pageRows = outputs.slice(0, limit);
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
  decodeCursor,
  encodeCursor,
  outputScript,
  parseLimit,
  readAddressUtxos,
  utxoPageSql,
};
