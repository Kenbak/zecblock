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
const { FLOW_POOL_IDS: POOLS } = require('../../lib/pools');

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
// legacy_in_by_address: each legacy transparent input address with the value
// it spent in the transaction, for attributing value moved into Bonsai coins.
const BLOCK_FLOW_SQL = `
  SELECT ${FLOW_COLUMNS}, t.block_height AS height, t.block_hash, COALESCE(t.tx_index, 0) AS tx_index,
         COALESCE(t.size, 0)::bigint AS size, COALESCE(t.fee, 0)::text AS fee,
         (SELECT COALESCE(json_agg(json_build_object('address', x.address, 'zat', x.zat::text)), '[]'::json)
            FROM (SELECT i.address, SUM(i.value) AS zat FROM transaction_inputs i
                  WHERE i.txid = t.txid AND i.address IS NOT NULL AND i.address NOT LIKE 'tu%'
                  GROUP BY i.address) x) AS legacy_in_by_address
  FROM transactions t
  JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
  WHERE t.block_height = ANY($1::int[]) AND ${hasBonsaiSql('t')}`;

/**
 * Direction of a Bonsai transaction, as lib/bonsai-sql bonsaiFlowSql decides
 * it: 'into' (creates Bonsai coins only), 'out' (spends them only), else by
 * which side has a legacy transparent part, 'within' when neither or both.
 */
function bonsaiFlowOf(row) {
  const pqOut = BigInt(row.pq_out) > 0n;
  const pqIn = BigInt(row.pq_in) > 0n;
  const legacyOut = BigInt(row.legacy_out) > 0n;
  const legacyIn = BigInt(row.legacy_in) > 0n;
  if (!pqIn) return 'into';
  if (!pqOut) return 'out';
  if (legacyOut && !legacyIn) return 'out';
  if (legacyIn && !legacyOut) return 'into';
  return 'within';
}

/** Whether the transaction also moves value into or out of a shielded pool. */
function touchesShielded(row) {
  return [row.vb_sapling, row.vb_orchard, row.vb_ironwood].some((v) => BigInt(v) !== 0n);
}

/**
 * Splits `total` zatoshis over entries in proportion to their zat, exactly
 * (largest remainder), e.g. value moved into Bonsai over legacy source
 * addresses when part of their inputs came back as legacy change.
 */
function apportion(total, entries) {
  const sum = entries.reduce((s, e) => s + e.zat, 0n);
  if (sum === 0n || total <= 0n) return entries.map(() => 0n);
  const shares = entries.map((e) => (total * e.zat) / sum);
  let left = total - shares.reduce((s, v) => s + v, 0n);
  const order = entries.map((e, i) => ({ i, rem: (total * e.zat) % sum })).sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.i - b.i));
  for (const { i } of order) { if (left <= 0n) break; shares[i] += 1n; left -= 1n; }
  return shares;
}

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
  KINDS, FLOW_COLUMNS, BLOCK_FLOW_SQL, classifyTransaction, utcDay, bonsaiFlowOf, touchesShielded, apportion,
  newFlows, addAmount, addTransaction, finishFlows, readPostQuantumFlows,
};
