'use strict';

/**
 * ZIP 233 (NU8) voluntary removal from circulation, summed over canonical
 * indexed transactions from NU8 activation through `endHeight`.
 *
 * Distinct from the fee share NU7 sends to the NSM reserve (feesToNsmZat):
 * a ZIP 233 amount is chosen by the sender and carried in the v7
 * transaction itself (`transactions.zip233_amount`, Rust migration 060).
 *
 * Returns null when NU8 is not active on the serving node (nothing to show),
 * and `totalZat: null` when the column is absent or any v7 transaction in the
 * range has no recorded amount: unknown, never a guessed zero.
 */

const columnCache = new WeakMap();

function nu8Height(info) {
  const nu8 = Object.values(info?.upgrades || {}).find((u) => u?.name === 'NU8');
  const height = Number(nu8?.activationheight);
  if (!Number.isSafeInteger(height) || height <= 0 || Number(info?.blocks) < height) return null;
  return height;
}

async function hasColumn(pool) {
  const cached = columnCache.get(pool);
  if (cached && cached.expires > Date.now()) return cached.value;
  const { rows } = await pool.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'zip233_amount'`,
  );
  const value = rows.length > 0;
  columnCache.set(pool, { value, expires: Date.now() + 10 * 60 * 1000 });
  return value;
}

const ZIP233_SQL = `
  SELECT sum(t.zip233_amount)::text AS total_zat,
         count(*) FILTER (WHERE t.zip233_amount IS NULL) AS missing,
         count(*) FILTER (WHERE t.zip233_amount > 0) AS transactions
  FROM transactions t
  JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
  WHERE t.block_height >= $1 AND t.block_height <= $2 AND t.version >= 7`;

async function zip233Removal(pool, info, endHeight) {
  const fromHeight = nu8Height(info);
  if (fromHeight == null) return null;
  const through = Number(endHeight);
  if (!Number.isSafeInteger(through) || through < fromHeight) {
    return { fromHeight, throughHeight: null, totalZat: null, transactions: null };
  }
  if (!(await hasColumn(pool))) return { fromHeight, throughHeight: through, totalZat: null, transactions: null };
  const { rows } = await pool.query(ZIP233_SQL, [fromHeight, through]);
  const row = rows[0] || {};
  const complete = Number(row.missing) === 0;
  return {
    fromHeight,
    throughHeight: through,
    totalZat: complete ? String(row.total_zat ?? '0') : null,
    transactions: complete ? Number(row.transactions) : null,
  };
}

module.exports = { zip233Removal, nu8Height, ZIP233_SQL };
