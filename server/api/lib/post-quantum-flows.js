'use strict';

/**
 * Value flows into and out of post-quantum (Bonsai, NU8) coins, exact from the
 * indexed chain.
 *
 * Bonsai coins sit in the transparent pool, so pool value balances never show
 * them. Instead every transaction that creates or spends a Bonsai coin is
 * balanced on its own:
 *
 *   net = Bonsai outputs - Bonsai inputs
 *
 *   net > 0  (value entered Bonsai) is attributed, in this order, to
 *            1. shielded pools (Sapling + Orchard + Ironwood value leaving them),
 *            2. legacy transparent inputs,
 *            3. the block reward (coinbase).
 *   net < 0  (value left Bonsai) is attributed, in this order, to
 *            1. shielded pools (value entering them),
 *            2. legacy transparent outputs,
 *            3. whatever remains is the fee (toFee).
 *
 * So the totals balance exactly: in - out equals the change in unspent
 * Bonsai value. Bonsai-to-Bonsai transfers move no value between sides; only
 * the fee they pay leaves Bonsai. A transaction with
 * both a shielded and a legacy side is split by that order, never counted
 * twice. Sprout is closed to deposits and is ignored. Amounts are integer
 * zatoshis (BigInt internally, decimal strings out); days are UTC days of the
 * block. Only transactions in canonical blocks count.
 */

const { bonsaiTxidsSql, hasBonsaiSql } = require('./bonsai-sql');

const POOLS = ['sapling', 'orchard', 'ironwood'];
const KINDS = ['fromShielded', 'fromLegacy', 'fromMining', 'toShielded', 'toLegacy', 'toFee'];

// Per-transaction columns the classifier reads (alias t = transactions).
const FLOW_COLUMNS = `
  t.txid, t.block_time, t.is_coinbase,
  COALESCE(t.value_balance_sapling, 0)::text AS vb_sapling,
  COALESCE(t.value_balance_orchard, 0)::text AS vb_orchard,
  COALESCE(t.value_balance_ironwood, 0)::text AS vb_ironwood,
  (SELECT COALESCE(SUM(o.value), 0) FROM transaction_outputs o
    WHERE o.txid = t.txid AND o.script_type = 'pq_bonsai')::text AS pq_out,
  (SELECT COALESCE(SUM(o.value), 0) FROM transaction_outputs o
    WHERE o.txid = t.txid AND o.address IS NOT NULL
      AND o.script_type IS DISTINCT FROM 'pq_bonsai')::text AS legacy_out,
  (SELECT COALESCE(SUM(i.value), 0) FROM transaction_inputs i
    WHERE i.txid = t.txid AND i.address LIKE 'tu%')::text AS pq_in,
  (SELECT COALESCE(SUM(i.value), 0) FROM transaction_inputs i
    WHERE i.txid = t.txid AND i.address IS NOT NULL AND i.address NOT LIKE 'tu%')::text AS legacy_in,
  ARRAY(SELECT DISTINCT i.address FROM transaction_inputs i
    WHERE i.txid = t.txid AND i.address IS NOT NULL AND i.address NOT LIKE 'tu%') AS legacy_in_addresses`;

// Every canonical Bonsai transaction. Reads all Bonsai rows: only for the live
// fallback before the summary job (lib/post-quantum-flow-summary) has run.
const FLOW_SQL = `
  WITH bt AS (${bonsaiTxidsSql()})
  SELECT ${FLOW_COLUMNS}
  FROM transactions t
  JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
  WHERE t.txid IN (SELECT txid FROM bt)`;

// Canonical Bonsai transactions of the given block heights ($1 int[]), with
// the block and size/fee facts the per-block summary stores. Probes each
// transaction of those blocks (two index lookups), so cost follows the
// number of blocks, not the Bonsai history.
const BLOCK_FLOW_SQL = `
  SELECT ${FLOW_COLUMNS}, t.block_height AS height, t.block_hash,
         COALESCE(t.size, 0)::bigint AS size, COALESCE(t.fee, 0)::text AS fee
  FROM transactions t
  JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
  WHERE t.block_height = ANY($1::int[]) AND ${hasBonsaiSql('t')}`;

const min = (a, b) => (a < b ? a : b);
const pos = (v) => (v > 0n ? v : 0n);

/** Which shielded pool a flow touched: the single pool with movement, else 'mixed'. */
function poolOf(balances, sign) {
  const moved = POOLS.filter((p) => (sign > 0 ? balances[p] > 0n : balances[p] < 0n));
  return moved.length === 1 ? moved[0] : 'mixed';
}

/** Splits one transaction's Bonsai net change into flows (all BigInt zatoshis). */
function classifyTransaction(row) {
  const vb = { sapling: BigInt(row.vb_sapling), orchard: BigInt(row.vb_orchard), ironwood: BigInt(row.vb_ironwood) };
  const shieldedOut = POOLS.reduce((s, p) => s + pos(vb[p]), 0n); // left shielded pools
  const shieldedIn = POOLS.reduce((s, p) => s + pos(-vb[p]), 0n); // entered shielded pools
  const net = BigInt(row.pq_out) - BigInt(row.pq_in);
  const flow = { fromShielded: 0n, fromLegacy: 0n, fromMining: 0n, toShielded: 0n, toLegacy: 0n, toFee: 0n, pool: null };
  if (net > 0n) {
    let left = net;
    flow.fromShielded = min(left, shieldedOut); left -= flow.fromShielded;
    flow.fromLegacy = min(left, BigInt(row.legacy_in)); left -= flow.fromLegacy;
    flow.fromMining = row.is_coinbase ? left : 0n;
    if (flow.fromShielded > 0n) flow.pool = poolOf(vb, 1);
  } else if (net < 0n) {
    let left = -net;
    flow.toShielded = min(left, shieldedIn); left -= flow.toShielded;
    flow.toLegacy = min(left, BigInt(row.legacy_out)); left -= flow.toLegacy;
    flow.toFee = left;
    if (flow.toShielded > 0n) flow.pool = poolOf(vb, -1);
  }
  return flow;
}

function utcDay(seconds) {
  return new Date(Number(seconds) * 1000).toISOString().slice(0, 10);
}

/** Empty running totals; feed with addFlow, read with finishFlows. */
function newFlows() {
  return {
    totals: Object.fromEntries(KINDS.map((k) => [k, { zat: 0n, transactions: 0 }])),
    byPool: { fromShielded: {}, toShielded: {} },
    days: new Map(),
    legacySources: new Set(),
  };
}

/** Adds `zat` zatoshis over `transactions` transactions of one kind (and shielded pool) on a UTC day. */
function addAmount(acc, { date, kind, pool, zat, transactions }) {
  if (zat === 0n) return;
  acc.totals[kind].zat += zat;
  acc.totals[kind].transactions += transactions;
  let day = acc.days.get(date);
  if (!day) { day = Object.fromEntries(KINDS.map((k) => [k, 0n])); acc.days.set(date, day); }
  day[kind] += zat;
  if ((kind === 'fromShielded' || kind === 'toShielded') && pool) {
    acc.byPool[kind][pool] = (acc.byPool[kind][pool] ?? 0n) + zat;
  }
}

/** Adds one classified transaction (see classifyTransaction). */
function addTransaction(acc, row, flow = classifyTransaction(row)) {
  const date = utcDay(row.block_time);
  for (const kind of KINDS) addAmount(acc, { date, kind, pool: flow.pool, zat: flow[kind], transactions: 1 });
  if (flow.fromLegacy > 0n) for (const a of row.legacy_in_addresses ?? []) acc.legacySources.add(a);
}

/**
 * @returns {{
 *   totals: Record<string, {zat: string, transactions: number}>,
 *   byPool: { fromShielded: Record<string,string>, toShielded: Record<string,string> },
 *   legacySourceAddresses: number,
 *   daily: Array<{date: string} & Record<string,string>>
 * }}
 */
function finishFlows(acc, legacySourceAddresses = acc.legacySources.size) {
  const str = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.toString()]));
  return {
    totals: Object.fromEntries(KINDS.map((k) => [k, { zat: acc.totals[k].zat.toString(), transactions: acc.totals[k].transactions }])),
    byPool: { fromShielded: str(acc.byPool.fromShielded), toShielded: str(acc.byPool.toShielded) },
    legacySourceAddresses,
    daily: [...acc.days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, d]) => ({ date, ...str(d) })),
  };
}

/** Flows computed live from every Bonsai transaction (fallback; see FLOW_SQL). */
async function readPostQuantumFlows(pool) {
  const { rows } = await pool.query(FLOW_SQL);
  const acc = newFlows();
  for (const row of rows) addTransaction(acc, row);
  return finishFlows(acc);
}

module.exports = {
  KINDS, BLOCK_FLOW_SQL, classifyTransaction, utcDay,
  newFlows, addAmount, addTransaction, finishFlows, readPostQuantumFlows,
};
