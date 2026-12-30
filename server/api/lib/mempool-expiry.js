'use strict';

/**
 * Expiry heights of transactions received by our node's mempool (migration
 * 069). Lets the API say that a transaction which never confirmed has expired.
 */

const TXID = /^[0-9a-f]{64}$/;

/** The table exists on mainnet only; elsewhere nothing is saved or queried. */
const enabled = () => (process.env.ZCASH_NETWORK || process.env.NETWORK || 'mainnet').toLowerCase() === 'mainnet';

/** Saves the expiry height of an arriving transaction. 0 means it never expires. */
async function recordExpiry(db, txid, expiryHeight) {
  if (!enabled() || !TXID.test(txid) || !Number.isSafeInteger(expiryHeight) || expiryHeight <= 0) return false;
  await db.query(
    'INSERT INTO mempool_expiries (txid, expiry_height) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [txid, expiryHeight]);
  return true;
}

/**
 * Expiry of a transaction that is not in the mempool. Null when we never saw
 * it, it has no expiry, or the index holds any record of it.
 *
 * A transaction can be mined in its expiry block but not after, so it has
 * expired once the indexed tip is past that height. One statement, so the tip
 * and the transaction come from the same snapshot, also on a lagging replica.
 */
async function readExpiry(db, txid) {
  if (!enabled()) return null;
  const { rows: [r] } = await db.query(`
    SELECT e.expiry_height, (SELECT max(height) FROM blocks) AS tip
    FROM mempool_expiries e
    WHERE e.txid = $1 AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.txid = e.txid)`, [txid]);
  if (!r || r.tip == null) return null;
  const height = Number(r.expiry_height);
  return { height, expired: Number(r.tip) > height };
}

module.exports = { recordExpiry, readExpiry };
