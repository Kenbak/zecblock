'use strict';

// Shielded pool sources and destinations (migration 048): where value entering
// each shielded pool comes from and where value leaving it goes, per UTC day.
// Writer used by server/jobs/refresh-pool-sources.js; reader used by the API
// (the API image ships server/lib).
//
// Authority: canonical transactions (block hash matched at its height) with
// their per-pool value balances, transparent inputs (and the transaction each
// input spends) and transparent outputs. Per-pool value balance: positive =
// value leaving that pool, negative = value entering it, exact zatoshis.
//
// Per transaction, with E = value entering pools and L = value leaving pools:
//   - M = min(E, L) moved pool to pool ("migration"), split across entering
//     and leaving pools in proportion to their amounts.
//   - E - M entered from the transparent side. Coinbase transactions are
//     "coinbase" (shielded block reward). Otherwise it is split across the
//     transparent inputs by value: an input spending a block-reward output is
//     "mining" when paid to that block's miner address, "funding" when paid to
//     a registered funding-stream address, else "other_coinbase" (for example
//     the historical Founders' Reward); an input from a labelled exchange is
//     "exchange"; a post-quantum (Bonsai, NU8) input is "post_quantum";
//     anything else is "transparent".
//   - L - M left to the transparent side: the fee first ("fee"), the rest split
//     across transparent outputs by value ("exchange", "post_quantum" for
//     Bonsai outputs, or "transparent").
//   - Value that cannot be attributed (unresolved input/output values, a
//     missing fee) is "unknown", never dropped, so per pool and day
//     sum(in) - sum(out) is the pool's exact net change.
// Splits use exact integer largest-remainder apportionment with both margins
// preserved. Attribution only follows the transaction itself: a pool that
// first moves rewards to another transparent address and shields from there
// reads as "transparent". Mining attribution is therefore a lower bound.
//
// Reader semantics: unavailable until a rebuild completes; stale while a
// rebuild runs, the classifier/labels/funding registry changed, or the job is
// behind the index tip. A covered day with no row is zero; a day outside
// coverage is null.

const crypto = require('crypto');
const x = require('./exchange-flows');
const { POOL_IDS: POOLS } = require('./pools');
const { POOL_BY_ADDRESS, getPoolName } = require('../api/mining-pools');

// Bump when classification or the SQL changes meaning: stored rows become
// stale and need `refresh-pool-sources --rebuild`.
// 2: post-quantum (Bonsai) legs are "post_quantum" instead of "transparent".
const CLASSIFIER_VERSION = 2;
const IN_CATEGORIES = Object.freeze(['migration', 'coinbase', 'mining', 'funding', 'other_coinbase', 'exchange', 'post_quantum', 'transparent', 'unknown']);
const OUT_CATEGORIES = Object.freeze(['migration', 'fee', 'exchange', 'post_quantum', 'transparent', 'unknown']);

// Post-quantum (Bonsai, NU8) addresses: tu1 (mainnet), tutest1, turegtest1.
// Legacy transparent addresses start t1/t3/tm/t2, never "tu".
const isPostQuantumAddress = a => /^(tu1|tutest1|turegtest1)/.test(a || '');
const DAY_S = 86_400;
const REORG_WINDOW = 1000;
const BATCH_DAYS = 7;
const TXID_BATCH = 5_000;
const STALE_LAG_BLOCKS = 24;

const dayOf = s => new Date(Number(s) * 1000).toISOString().slice(0, 10);
const dayStart = d => Date.parse(`${d}T00:00:00Z`) / 1000;
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_S * 1000).toISOString().slice(0, 10);

// ─── Apportionment ──────────────────────────────────────────────────────────

/**
 * Split `total` (BigInt >= 0) across entries [{ key, weight (BigInt >= 0) }] in
 * proportion to weight, exactly: floor shares plus one zatoshi to the largest
 * remainders (ties by entry order). Returns Map key -> BigInt summing to total,
 * or null when there is nothing to split by.
 */
function apportion(total, entries) {
  const live = entries.filter(e => e.weight > 0n);
  const sum = live.reduce((a, e) => a + e.weight, 0n);
  if (total === 0n) return new Map(live.map(e => [e.key, 0n]));
  if (sum === 0n) return null;
  const parts = live.map((e, i) => ({ key: e.key, i, base: total * e.weight / sum, rem: total * e.weight % sum }));
  let left = total - parts.reduce((a, p) => a + p.base, 0n);
  for (const p of [...parts].sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1))) {
    if (left === 0n) break;
    p.base += 1n; left -= 1n;
  }
  return new Map(parts.map(p => [p.key, p.base]));
}

/**
 * Exact matrix with fixed row and column margins (both summing to the same
 * total): rows are filled in order, each apportioned over the columns'
 * remaining capacity; the last row takes what remains.
 */
function fillMatrix(rows, cols) {
  const remaining = new Map(cols.map(c => [c.key, c.amount]));
  const cells = [];
  rows.forEach((row, i) => {
    if (row.amount === 0n) return;
    const last = i === rows.length - 1 || rows.slice(i + 1).every(r => r.amount === 0n);
    const split = last ? new Map(remaining) : apportion(row.amount, cols.map(c => ({ key: c.key, weight: remaining.get(c.key) })));
    for (const [col, amount] of split) {
      if (amount <= 0n) continue;
      cells.push({ row: row.key, col, amount });
      remaining.set(col, remaining.get(col) - amount);
    }
  });
  return cells;
}

// ─── Classifier ─────────────────────────────────────────────────────────────

/** Funding-stream recipient addresses from the miner registry. */
const FUNDING_ADDRESSES = Object.freeze(Object.entries(POOL_BY_ADDRESS).filter(([, p]) => p.isFundingStream).map(([a]) => a).sort());

function versionOf(labels, funding = FUNDING_ADDRESSES) {
  const fundingHash = crypto.createHash('sha256').update(funding.join('\n')).digest('hex').slice(0, 12);
  return `c${CLASSIFIER_VERSION}:${labels.fingerprint}:${fundingHash}`;
}

/** address -> exchange entity id (named or `other:*`). */
function labelMap(labels) {
  return new Map(labels.addresses.map((a, i) => [a, labels.entities[i]]));
}

function inputSource(input, ctx) {
  const address = input.address || '';
  if (input.fromCoinbase) {
    if (ctx.funding.has(address)) return ['funding', address];
    if (address && address === input.minerAddress) return ['mining', address];
    return ['other_coinbase', address];
  }
  if (isPostQuantumAddress(address)) return ['post_quantum', ''];
  const entity = ctx.labels.get(address);
  if (entity) return ['exchange', x.postable(entity) ? entity : 'other'];
  return ['transparent', ''];
}

function outputDestination(output, ctx) {
  if (isPostQuantumAddress(output.address)) return ['post_quantum', ''];
  const entity = ctx.labels.get(output.address || '');
  if (entity) return ['exchange', x.postable(entity) ? entity : 'other'];
  return ['transparent', ''];
}

/** Category/detail weights for legs; null when any leg value is unknown or none carries value. */
function legWeights(legs, classifyLeg, ctx) {
  const weights = new Map();
  for (const leg of legs) {
    if (leg.value == null) return null;
    if (leg.value <= 0n) continue;
    const [category, detail] = classifyLeg(leg, ctx);
    const key = `${category}\u0000${detail}`;
    weights.set(key, (weights.get(key) || 0n) + leg.value);
  }
  return weights.size ? [...weights].map(([key, weight]) => ({ key, weight })) : null;
}

const splitKey = key => { const i = key.indexOf('\u0000'); return [key.slice(0, i), key.slice(i + 1)]; };

/**
 * Classify one transaction. tx: { txid, time, isCoinbase, fee (BigInt|null),
 * vb: { pool: BigInt|null }, inputs: [{ address, value (BigInt|null),
 * fromCoinbase, minerAddress }], outputs: [{ address, value (BigInt|null) }] }.
 * Returns { rows: [{ pool, direction, category, detail, amount (BigInt) }], skipped }.
 */
function classify(tx, ctx) {
  if (POOLS.some(p => tx.vb[p] == null)) return { rows: [], skipped: 'unknown-value-balance' };
  const entering = POOLS.filter(p => tx.vb[p] < 0n).map(p => ({ key: p, amount: -tx.vb[p] }));
  const leaving = POOLS.filter(p => tx.vb[p] > 0n).map(p => ({ key: p, amount: tx.vb[p] }));
  const E = entering.reduce((a, p) => a + p.amount, 0n);
  const L = leaving.reduce((a, p) => a + p.amount, 0n);
  if (E === 0n && L === 0n) return { rows: [], skipped: null };
  const rows = [];
  const M = E < L ? E : L;

  // Pool to pool: margins are each side's share of M.
  const migIn = apportion(M, entering.map(p => ({ key: p.key, weight: p.amount }))) || new Map();
  const migOut = apportion(M, leaving.map(p => ({ key: p.key, weight: p.amount }))) || new Map();
  if (M > 0n) {
    for (const cell of fillMatrix(entering.map(p => ({ key: p.key, amount: migIn.get(p.key) || 0n })),
      leaving.map(p => ({ key: p.key, amount: migOut.get(p.key) || 0n })))) {
      rows.push({ pool: cell.row, direction: 'in', category: 'migration', detail: cell.col, amount: cell.amount });
      rows.push({ pool: cell.col, direction: 'out', category: 'migration', detail: cell.row, amount: cell.amount });
    }
  }

  if (E > M) {
    const R = E - M;
    let categories;
    if (tx.isCoinbase) categories = new Map([[`coinbase\u0000`, R]]);
    else {
      const weights = legWeights(tx.inputs, inputSource, ctx);
      categories = weights ? apportion(R, weights) : null;
      if (!categories) categories = new Map([[`unknown\u0000`, R]]);
    }
    const poolRows = entering.map(p => ({ key: p.key, amount: p.amount - (migIn.get(p.key) || 0n) }));
    for (const cell of fillMatrix(poolRows, [...categories].map(([key, amount]) => ({ key, amount })))) {
      const [category, detail] = splitKey(cell.col);
      rows.push({ pool: cell.row, direction: 'in', category, detail, amount: cell.amount });
    }
  }

  if (L > M) {
    const D = L - M;
    const categories = new Map();
    let rest = D;
    if (tx.fee == null) categories.set(`unknown\u0000`, D), rest = 0n;
    else {
      const fee = tx.fee < 0n ? 0n : tx.fee > D ? D : tx.fee;
      if (fee > 0n) categories.set(`fee\u0000`, fee);
      rest = D - fee;
    }
    if (rest > 0n) {
      const weights = legWeights(tx.outputs, outputDestination, ctx);
      const split = weights ? apportion(rest, weights) : null;
      if (split) for (const [key, amount] of split) categories.set(key, (categories.get(key) || 0n) + amount);
      else categories.set(`unknown\u0000`, (categories.get(`unknown\u0000`) || 0n) + rest);
    }
    const poolRows = leaving.map(p => ({ key: p.key, amount: p.amount - (migOut.get(p.key) || 0n) }));
    for (const cell of fillMatrix(poolRows, [...categories].map(([key, amount]) => ({ key, amount })))) {
      const [category, detail] = splitKey(cell.col);
      rows.push({ pool: cell.row, direction: 'out', category, detail, amount: cell.amount });
    }
  }
  return { rows: rows.filter(r => r.amount > 0n), skipped: null };
}

// ─── Reads ──────────────────────────────────────────────────────────────────

const big = v => (v == null ? null : BigInt(v));

// Canonical transactions in [$1, $2) that move value in or out of any pool.
// A NULL balance is included so it is counted as skipped, never read as 0.
const TX_SQL = `SELECT t.txid, t.block_time, t.is_coinbase, t.fee::text AS fee, t.vin_count, t.vout_count,
    t.value_balance_sprout::text AS vb_sprout, t.value_balance_sapling::text AS vb_sapling,
    t.value_balance_orchard::text AS vb_orchard, t.value_balance_ironwood::text AS vb_ironwood
  FROM transactions t JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
  WHERE t.block_time >= $1 AND t.block_time < $2
    AND (t.value_balance_sprout IS DISTINCT FROM 0 OR t.value_balance_sapling IS DISTINCT FROM 0
      OR t.value_balance_orchard IS DISTINCT FROM 0 OR t.value_balance_ironwood IS DISTINCT FROM 0)`;

// The same columns for explicit transactions (label repair), canonical and pool-moving only.
const TX_BY_TXIDS_SQL = TX_SQL.replace('WHERE t.block_time >= $1 AND t.block_time < $2', 'WHERE t.txid = ANY($1::text[])');

// Each input with whether it spends a block-reward output and that block's miner address.
const INPUT_SQL = `SELECT i.txid, i.address, i.value::text AS value, p.is_coinbase AS from_coinbase, pb.miner_address
  FROM transaction_inputs i
  LEFT JOIN transactions p ON p.txid = i.prev_txid
  LEFT JOIN blocks pb ON p.is_coinbase AND pb.height = p.block_height AND pb.hash = p.block_hash
  WHERE i.txid = ANY($1::text[])`;
const OUTPUT_SQL = `SELECT txid, address, value::text AS value FROM transaction_outputs WHERE txid = ANY($1::text[])`;

async function legsFor(db, sql, txids) {
  const byTx = new Map();
  for (let i = 0; i < txids.length; i += TXID_BATCH) {
    const { rows } = await db.query(sql, [txids.slice(i, i + TXID_BATCH)]);
    for (const r of rows) {
      if (!byTx.has(r.txid)) byTx.set(r.txid, []);
      byTx.get(r.txid).push({ address: r.address, value: big(r.value), fromCoinbase: r.from_coinbase === true, minerAddress: r.miner_address || null });
    }
  }
  return byTx;
}

/**
 * Classify every canonical pool-moving transaction with block_time in
 * [fromS, toS). Returns { days: Map key -> { amount, txs }, txs, skipped }
 * keyed by `day|pool|direction|category|detail`.
 */
/** Transaction rows (TX_SQL columns) with their legs, ready to classify. */
async function withLegs(db, rows) {
  const inputs = await legsFor(db, INPUT_SQL, rows.filter(r => !r.is_coinbase && Number(r.vin_count) > 0).map(r => r.txid));
  const outputs = await legsFor(db, OUTPUT_SQL, rows.filter(r => Number(r.vout_count) > 0).map(r => r.txid));
  return rows.map(r => {
    const tx = { txid: r.txid, time: Number(r.block_time), isCoinbase: Boolean(r.is_coinbase), fee: big(r.fee),
      vb: { sprout: big(r.vb_sprout), sapling: big(r.vb_sapling), orchard: big(r.vb_orchard), ironwood: big(r.vb_ironwood) },
      inputs: inputs.get(r.txid) || [], outputs: outputs.get(r.txid) || [] };
    // A transaction the index says has legs but whose legs are missing is unresolved.
    if (!tx.isCoinbase && Number(r.vin_count) > 0 && !inputs.has(r.txid)) tx.inputs = [{ address: null, value: null }];
    if (Number(r.vout_count) > 0 && !outputs.has(r.txid)) tx.outputs = [{ address: null, value: null }];
    return tx;
  });
}

async function readWindow(db, ctx, fromS, toS) {
  const { rows } = await db.query(TX_SQL, [fromS, toS]);
  const agg = new Map();
  const skipped = {};
  for (const tx of await withLegs(db, rows)) {
    const result = classify(tx, ctx);
    if (result.skipped) skipped[result.skipped] = (skipped[result.skipped] || 0) + 1;
    const day = dayOf(tx.time);
    for (const row of result.rows) {
      const key = [day, row.pool, row.direction, row.category, row.detail].join('|');
      const cur = agg.get(key) || { amount: 0n, txs: 0 };
      cur.amount += row.amount; cur.txs += 1;
      agg.set(key, cur);
    }
  }
  return { days: agg, txs: rows.length, skipped };
}

// ─── Writer ─────────────────────────────────────────────────────────────────

async function readState(db) {
  const { rows } = await db.query(`SELECT ready, version, coverage_from_day::text AS coverage_from_day, through_height, through_hash,
    through_time, rebuild_version, rebuild_next_day::text AS rebuild_next_day, last_run_at, last_skipped
    FROM shielded_pool_source_state WHERE id = 1`);
  const s = rows[0];
  if (!s) return null;
  const num = v => (v == null ? null : Number(v));
  return { ...s, through_height: num(s.through_height), through_time: num(s.through_time) };
}

async function chainTip(db) {
  const { rows } = await db.query('SELECT height, hash, timestamp FROM blocks ORDER BY height DESC LIMIT 1');
  return rows[0] ? { height: Number(rows[0].height), hash: rows[0].hash, time: Number(rows[0].timestamp) } : null;
}

/** Load the classification context (exchange labels, funding registry) and its version. */
async function loadContext(db) {
  const labels = await x.loadLabels(db);
  return { labels: labelMap(labels), labelSet: labels, funding: new Set(FUNDING_ADDRESSES), version: versionOf(labels), labelCount: labels.addresses.length };
}

/** Replace the daily rows of [fromDay, toDay) with `days` and run `after` in one transaction. */
async function replaceDays(client, fromDay, toDay, days, after) {
  const cols = { day: [], pool: [], direction: [], category: [], detail: [], amount: [], txs: [] };
  for (const [key, v] of days) {
    const [day, pool, direction, category, detail] = key.split('|');
    if (day < fromDay || day >= toDay) throw new Error(`row for ${day} outside [${fromDay}, ${toDay})`);
    cols.day.push(day); cols.pool.push(pool); cols.direction.push(direction); cols.category.push(category);
    cols.detail.push(detail); cols.amount.push(v.amount.toString()); cols.txs.push(v.txs);
  }
  await client.query('BEGIN');
  try {
    const del = await client.query('DELETE FROM shielded_pool_source_daily WHERE day >= $1::date AND day < $2::date', [fromDay, toDay]);
    if (cols.day.length) await client.query(`INSERT INTO shielded_pool_source_daily(day, pool, direction, category, detail, amount_zat, tx_count)
      SELECT * FROM unnest($1::date[], $2::text[], $3::text[], $4::text[], $5::text[], $6::bigint[], $7::int[])`,
    [cols.day, cols.pool, cols.direction, cols.category, cols.detail, cols.amount, cols.txs]);
    if (after) await after(client);
    await client.query('COMMIT');
    return { deleted: del.rowCount, inserted: cols.day.length };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

const mergeSkipped = (into, from) => { for (const [k, v] of Object.entries(from)) into[k] = (into[k] || 0) + v; return into; };

/**
 * Full rebuild from the first indexed block's UTC day, in day batches.
 * Resumes an interrupted rebuild of the same version. Readers see `stale`
 * until the final step publishes the new version.
 */
async function rebuild(client, { ctx, batchDays = BATCH_DAYS, log = () => {}, now = () => Date.now() } = {}) {
  const started = now();
  const state = await readState(client);
  if (!state) throw new Error('shielded_pool_source_state missing: apply migration 048 first');
  const { rows: [first] } = await client.query('SELECT min(timestamp) AS t FROM blocks');
  if (first?.t == null) throw new Error('no blocks indexed');
  const coverageFrom = dayOf(first.t);
  const resume = state.rebuild_version === ctx.version && state.rebuild_next_day != null;
  let day = resume ? state.rebuild_next_day : coverageFrom;
  log(`${resume ? 'Resuming' : 'Starting'} rebuild ${ctx.version} at ${day}; ${ctx.labelCount} exchange-labelled addresses`);
  await client.query('UPDATE shielded_pool_source_state SET rebuild_version = $1, rebuild_next_day = $2, updated_at = now() WHERE id = 1', [ctx.version, day]);
  const skipped = resume && state.last_skipped?.rebuild === ctx.version ? { ...(state.last_skipped.counts || {}) } : {};
  const totals = { batches: 0, txs: 0, rows: 0, readMs: 0, writeMs: 0 };
  // `tip` is read before each window, so after the last one every block up to it is covered.
  let tip = await chainTip(client);
  for (;;) {
    const tomorrow = addDays(dayOf(Math.floor(now() / 1000)), 1);
    if (day >= tomorrow) break;
    const end = [addDays(day, batchDays), tomorrow].sort()[0];
    tip = await chainTip(client);
    const t0 = now();
    const read = await readWindow(client, ctx, dayStart(day), dayStart(end));
    const t1 = now();
    mergeSkipped(skipped, read.skipped);
    const w = await replaceDays(client, day, end, read.days, c => c.query(
      'UPDATE shielded_pool_source_state SET rebuild_next_day = $1, last_skipped = $2, updated_at = now() WHERE id = 1',
      [end, { rebuild: ctx.version, counts: skipped }]));
    totals.batches++; totals.txs += read.txs; totals.rows += w.inserted;
    totals.readMs += t1 - t0; totals.writeMs += now() - t1;
    log(`  ${day}..${addDays(end, -1)}: ${read.txs} txs, ${w.inserted} rows, read ${t1 - t0}ms write ${now() - t1}ms`);
    day = end;
  }
  await client.query(`UPDATE shielded_pool_source_state SET ready = true, version = $1, coverage_from_day = $2, through_height = $3,
      through_hash = $4, through_time = $5, rebuild_version = NULL, rebuild_next_day = NULL, last_run_at = now(), last_skipped = $6,
      updated_at = now() WHERE id = 1`,
  [ctx.version, coverageFrom, tip.height, tip.hash, tip.time, { rebuild: ctx.version, counts: skipped }]);
  if (ctx.labelSet) await writeLabelSnapshot(client, ctx.labelSet);
  return { ...totals, skipped, tip, coverageFrom, elapsedMs: now() - started };
}

// ─── Label repair ───────────────────────────────────────────────────────────

const MAX_REPAIR_TXS = 200_000;
const versionParts = v => { const [classifier, labels, funding] = String(v || '').split(':'); return { classifier, labels, funding }; };
/** True when two versions differ only in their exchange-label fingerprint. */
function labelsOnlyChange(stored, live) {
  const a = versionParts(stored), b = versionParts(live);
  return a.classifier === b.classifier && a.funding === b.funding && a.labels !== b.labels;
}

async function readLabelSnapshot(db) {
  try {
    const { rows } = await db.query('SELECT address, entity FROM shielded_pool_source_labels ORDER BY address');
    return x.labelSet(rows.map(r => r.address), rows.map(r => r.entity));
  } catch (error) {
    if (error.code === '42P01') return null; // migration 049 not applied yet
    throw error;
  }
}

async function writeLabelSnapshot(db, labels) {
  try {
    await db.query('DELETE FROM shielded_pool_source_labels');
    if (labels.addresses.length) await db.query('INSERT INTO shielded_pool_source_labels(address, entity) SELECT * FROM unnest($1::text[], $2::text[])',
      [labels.addresses, labels.entities]);
  } catch (error) {
    if (error.code !== '42P01') throw error;
  }
}

/** Write the live labels as the snapshot when none exists (rows already use them). */
async function ensureLabelSnapshot(db, labels) {
  const stored = await readLabelSnapshot(db);
  if (stored && stored.fingerprint !== labels.fingerprint && stored.addresses.length === 0) await writeLabelSnapshot(db, labels);
}

/** Addresses whose entity differs between two label sets (added, removed or remapped). */
function changedAddresses(before, after) {
  const a = new Map(before.addresses.map((addr, i) => [addr, before.entities[i]]));
  const b = new Map(after.addresses.map((addr, i) => [addr, after.entities[i]]));
  const out = [];
  for (const [addr, e] of a) if (b.get(addr) !== e) out.push(addr);
  for (const addr of b.keys()) if (!a.has(addr)) out.push(addr);
  return out.sort();
}

/**
 * Exact per-key deltas from re-classifying `txs` under `oldCtx` then `newCtx`:
 * every old row is subtracted and every new row added, amounts and counts.
 */
function labelDeltas(txs, oldCtx, newCtx) {
  const delta = new Map();
  const add = (tx, ctx, sign) => {
    const day = dayOf(tx.time);
    for (const row of classify(tx, ctx).rows) {
      const key = [day, row.pool, row.direction, row.category, row.detail].join('|');
      const cur = delta.get(key) || { amount: 0n, txs: 0 };
      cur.amount += BigInt(sign) * row.amount; cur.txs += sign;
      delta.set(key, cur);
    }
  };
  for (const tx of txs) { add(tx, oldCtx, -1); add(tx, newCtx, 1); }
  for (const [key, d] of delta) if (d.amount === 0n && d.txs === 0) delta.delete(key);
  return delta;
}

/** Apply deltas to the daily rows; rows that reach zero are removed. Throws on any inconsistency. */
async function applyDeltas(client, delta) {
  if (!delta.size) return { updated: 0, inserted: 0, deleted: 0 };
  const cols = { day: [], pool: [], direction: [], category: [], detail: [], amount: [], txs: [] };
  for (const [key, d] of delta) {
    const [day, pool, direction, category, detail] = key.split('|');
    cols.day.push(day); cols.pool.push(pool); cols.direction.push(direction); cols.category.push(category);
    cols.detail.push(detail); cols.amount.push(d.amount.toString()); cols.txs.push(d.txs);
  }
  const params = [cols.day, cols.pool, cols.direction, cols.category, cols.detail, cols.amount, cols.txs];
  const U = `unnest($1::date[], $2::text[], $3::text[], $4::text[], $5::text[], $6::bigint[], $7::int[]) AS u(day, pool, direction, category, detail, a, n)`;
  const match = 'd.day = u.day AND d.pool = u.pool AND d.direction = u.direction AND d.category = u.category AND d.detail = u.detail';
  const { rows: [bad] } = await client.query(`SELECT count(*)::int AS n FROM ${U}
    LEFT JOIN shielded_pool_source_daily d ON ${match}
    WHERE COALESCE(d.amount_zat, 0) + u.a < 0 OR COALESCE(d.tx_count, 0) + u.n < 0
      OR ((COALESCE(d.amount_zat, 0) + u.a = 0) <> (COALESCE(d.tx_count, 0) + u.n = 0))`, params);
  if (bad.n > 0) throw new Error(`label repair would leave ${bad.n} inconsistent daily rows`);
  const del = await client.query(`DELETE FROM shielded_pool_source_daily d USING ${U}
    WHERE ${match} AND d.amount_zat + u.a = 0`, params);
  const upd = await client.query(`UPDATE shielded_pool_source_daily d SET amount_zat = d.amount_zat + u.a, tx_count = d.tx_count + u.n
    FROM ${U} WHERE ${match} AND d.amount_zat + u.a > 0`, params);
  const ins = await client.query(`INSERT INTO shielded_pool_source_daily(day, pool, direction, category, detail, amount_zat, tx_count)
    SELECT u.day, u.pool, u.direction, u.category, u.detail, u.a, u.n FROM ${U}
    WHERE u.a > 0 AND NOT EXISTS (SELECT 1 FROM shielded_pool_source_daily d WHERE ${match})`, params);
  return { updated: upd.rowCount, inserted: ins.rowCount, deleted: del.rowCount };
}

/**
 * Re-classify only the pool-moving transactions (before `beforeS`) touching
 * addresses whose label changed, from the stored snapshot to the live labels,
 * and adopt the new labels, all in one transaction. Later days are re-read
 * by the incremental run with the new labels anyway.
 */
async function repairLabels(client, { state, ctx, beforeS, maxAffected = MAX_REPAIR_TXS, log = () => {} }) {
  const snapshot = await readLabelSnapshot(client);
  if (!snapshot || snapshot.fingerprint !== versionParts(state.version).labels) return { action: 'version-changed', reason: 'no-label-snapshot' };
  const changed = changedAddresses(snapshot, ctx.labelSet);
  const { rows } = await client.query(`SELECT DISTINCT at.txid FROM address_transactions at
    WHERE at.address = ANY($1::text[]) AND at.block_time < $2`, [changed, beforeS]);
  const txids = rows.map(r => r.txid).sort();
  log(`Labels changed: ${changed.length} addresses, ${txids.length} transactions to re-classify`);
  if (txids.length > maxAffected) return { action: 'version-changed', reason: 'too-many-affected', affected: txids.length };
  const oldCtx = { labels: labelMap(snapshot), funding: ctx.funding };
  const delta = new Map();
  for (let i = 0; i < txids.length; i += TXID_BATCH) {
    const { rows: txRows } = await client.query(TX_BY_TXIDS_SQL, [txids.slice(i, i + TXID_BATCH)]);
    for (const [key, d] of labelDeltas(await withLegs(client, txRows), oldCtx, ctx)) {
      const cur = delta.get(key) || { amount: 0n, txs: 0 };
      cur.amount += d.amount; cur.txs += d.txs; delta.set(key, cur);
    }
  }
  await client.query('BEGIN');
  try {
    const applied = await applyDeltas(client, delta);
    await writeLabelSnapshot(client, ctx.labelSet);
    await client.query('UPDATE shielded_pool_source_state SET version = $1, updated_at = now() WHERE id = 1', [ctx.version]);
    await client.query('COMMIT');
    log(`Label repair: ${changed.length} addresses, ${txids.length} transactions, ${delta.size} daily keys changed`);
    return { action: 'repaired', addresses: changed.length, txs: txids.length, keys: delta.size, ...applied };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

/**
 * Incremental run: re-read from the day before the last covered block (or
 * further back after a tip reorg) through today and replace those days.
 */
async function refresh(client, { ctx, log = () => {}, now = () => Date.now(), maxAffected = MAX_REPAIR_TXS } = {}) {
  const state = await readState(client);
  if (!state) throw new Error('shielded_pool_source_state missing: apply migration 048 first');
  if (state.rebuild_version) return { action: 'rebuild-in-progress' };
  if (!state.ready) return { action: 'not-built' };
  let fromDay = addDays(dayOf(state.through_time), -1);
  let repair = null;
  if (state.version !== ctx.version) {
    // Only an exchange-label change can be repaired in place; a classifier or
    // funding-registry change needs a full rebuild.
    if (!labelsOnlyChange(state.version, ctx.version) || !ctx.labelSet) return { action: 'version-changed' };
    repair = await repairLabels(client, { state, ctx, beforeS: dayStart(fromDay), maxAffected, log });
    if (repair.action !== 'repaired') return repair;
  } else if (ctx.labelSet) {
    // Bootstrap the snapshot after migration 049: rows already match the live labels.
    await ensureLabelSnapshot(client, ctx.labelSet);
  }
  const tip = await chainTip(client);
  const { rows: [h] } = await client.query('SELECT hash FROM blocks WHERE height = $1', [state.through_height]);
  const reorged = !h || h.hash !== state.through_hash;
  if (reorged) {
    const { rows: [old] } = await client.query('SELECT min(timestamp) AS t FROM blocks WHERE height >= $1', [state.through_height - REORG_WINDOW]);
    if (old?.t != null) fromDay = [fromDay, addDays(dayOf(old.t), -1)].sort()[0];
    log(`Tip reorg below ${state.through_height}; re-reading from ${fromDay}`);
  }
  if (fromDay < state.coverage_from_day) fromDay = state.coverage_from_day;
  const toDay = addDays(dayOf(Math.floor(now() / 1000)), 1);
  const read = await readWindow(client, ctx, dayStart(fromDay), dayStart(toDay));
  const w = await replaceDays(client, fromDay, toDay, read.days, c => c.query(
    `UPDATE shielded_pool_source_state SET through_height = $1, through_hash = $2, through_time = $3, last_run_at = now(),
      last_skipped = $4, updated_at = now() WHERE id = 1`,
    [tip.height, tip.hash, tip.time, { from: fromDay, to: toDay, counts: read.skipped }]));
  return { action: 'incremental', fromDay, toDay, reorged, txs: read.txs, ...w, skipped: read.skipped, repair };
}

// ─── Readers ────────────────────────────────────────────────────────────────

async function status(db, { version } = {}) {
  const state = await readState(db).catch(error => { if (error.code === '42P01') return null; throw error; });
  if (!state || !state.ready) return { status: 'unavailable', reason: state?.rebuild_version ? 'rebuild-in-progress' : 'not-built', state };
  const live = version || (await loadContext(db)).version;
  const tip = await chainTip(db);
  const lagBlocks = tip ? tip.height - state.through_height : null;
  let reason = null;
  if (state.rebuild_version) reason = 'rebuild-in-progress';
  else if (String(state.version).split(':')[0] !== String(live).split(':')[0]) reason = 'classifier-changed';
  else if (state.version !== live) reason = 'labels-changed';
  else if (lagBlocks == null || lagBlocks > STALE_LAG_BLOCKS) reason = 'behind-tip';
  return { status: reason ? 'stale' : 'ok', reason, state, tipHeight: tip?.height ?? null, lagBlocks };
}

class PoolSourceQueryError extends Error {
  // publicMessage is always one of the fixed strings below, safe to return to clients.
  constructor(message, status = 400, extra = {}) { super(message); this.publicMessage = message; this.status = status; Object.assign(this, extra); }
}

const PERIOD_DAYS = Object.freeze({ today: 0, '7d': 7, '30d': 30, '90d': 90, '1y': 365 });
const PERIODS = Object.freeze([...Object.keys(PERIOD_DAYS), 'all']);
const GRANULARITIES = Object.freeze(['day', 'week', 'month']);
const MAX_DAYS = 4000;
const DETAIL_LIMIT = 25;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = d => DATE.test(d) && Number.isFinite(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

/**
 * Validate a query. A period selects the N most recent completed UTC days
 * plus today so far (reported as partial); `all` runs from coverage start
 * through today. Explicit from/to (inclusive) may include today.
 */
function parseQuery(query = {}, now = Date.now()) {
  const allowed = new Set(['pool', 'period', 'from', 'to', 'granularity']);
  for (const key of Object.keys(query)) if (!allowed.has(key)) throw new PoolSourceQueryError('Unknown query parameter');
  const pool = String(query.pool ?? '');
  if (!POOLS.includes(pool)) throw new PoolSourceQueryError(`pool must be one of ${POOLS.join(', ')}`);
  const today = new Date(now).toISOString().slice(0, 10);
  const hasRange = query.from != null || query.to != null;
  if (hasRange && query.period != null) throw new PoolSourceQueryError('Use period or from/to, not both');
  let period = null, from = null, to = null;
  if (hasRange) {
    to = query.to == null ? today : String(query.to);
    if (!validDate(to)) throw new PoolSourceQueryError('to must be YYYY-MM-DD');
    if (query.from == null) throw new PoolSourceQueryError('from is required with to');
    from = String(query.from);
    if (!validDate(from)) throw new PoolSourceQueryError('from must be YYYY-MM-DD');
    if (from > to) throw new PoolSourceQueryError('from must not be after to');
    if ((Date.parse(to) - Date.parse(from)) / (DAY_S * 1000) + 1 > MAX_DAYS) throw new PoolSourceQueryError(`At most ${MAX_DAYS} days`);
  } else {
    period = query.period == null ? '30d' : String(query.period);
    if (!PERIODS.includes(period)) throw new PoolSourceQueryError('period must be today, 7d, 30d, 90d, 1y or all');
    to = today;
    from = period === 'all' ? null : addDays(today, -PERIOD_DAYS[period]);
  }
  const spanDays = from ? (Date.parse(to) - Date.parse(from)) / (DAY_S * 1000) + 1 : Infinity;
  const granularity = query.granularity == null ? (spanDays <= 120 ? 'day' : spanDays <= 800 ? 'week' : 'month') : String(query.granularity);
  if (!GRANULARITIES.includes(granularity)) throw new PoolSourceQueryError('granularity must be day, week or month');
  return { pool, period, from, to, granularity };
}

function bucketOf(day, granularity) {
  if (granularity === 'day') return day;
  if (granularity === 'month') return `${day.slice(0, 7)}-01`;
  const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(day, -weekday);
}

/** Display name for a detail value, from the registries; null when unnamed. */
function detailLabel(category, detail) {
  if (!detail) return null;
  if (category === 'migration') return detail.charAt(0).toUpperCase() + detail.slice(1);
  if (category === 'exchange') return x.ENTITIES[detail]?.name ?? null;
  if (category === 'mining') return getPoolName(detail);
  if (category === 'funding' || category === 'other_coinbase') return POOL_BY_ADDRESS[detail]?.name ?? null;
  return null;
}

/**
 * Sources and destinations of one pool over a window. Buckets outside
 * coverage are null; totals are null unless every requested day is covered.
 */
async function poolSources(db, query, { now = Date.now() } = {}) {
  const q = parseQuery(query, now);
  const st = await status(db);
  if (st.status === 'unavailable') throw new PoolSourceQueryError('Pool source history is not available yet', 503, { reason: st.reason });
  const s = st.state;
  const coverageFrom = s.coverage_from_day, throughDay = dayOf(s.through_time);
  const from = q.from ?? coverageFrom;
  // A period runs through today, but never past the latest covered day: just
  // after UTC midnight today has no block yet and must not void the window.
  if (q.period && q.to > throughDay) q.to = throughDay;
  if (from > q.to) throw new PoolSourceQueryError('Window is before coverage');
  const { rows } = await db.query(`SELECT day::text AS day, direction, category, detail, amount_zat::text AS amount, tx_count
    FROM shielded_pool_source_daily WHERE pool = $1 AND day BETWEEN $2::date AND $3::date`, [q.pool, from, q.to]);

  const buckets = new Map();
  const dayCoverage = new Map();
  let uncovered = 0, partial = 0, complete = 0;
  for (let d = from; d <= q.to; d = addDays(d, 1)) {
    const coverage = d < coverageFrom || d > throughDay ? 'none' : d === throughDay ? 'partial' : 'complete';
    dayCoverage.set(d, coverage);
    if (coverage === 'none') uncovered++; else if (coverage === 'partial') partial++; else complete++;
    const key = bucketOf(d, q.granularity);
    const b = buckets.get(key) || { date: key, days: 0, covered: 0, partial: false, in: {}, out: {}, inZat: 0n, outZat: 0n };
    b.days++;
    if (coverage !== 'none') b.covered++;
    if (coverage === 'partial') b.partial = true;
    buckets.set(key, b);
  }
  const detail = { in: new Map(), out: new Map() };
  const category = { in: new Map(), out: new Map() };
  // Completed days only (for per-day averages) and the partial day (today so far).
  const done = { in: 0n, out: 0n };
  const today = { in: 0n, out: 0n };
  for (const r of rows) {
    const amount = BigInt(r.amount);
    const cov = dayCoverage.get(r.day);
    if (cov === 'complete') done[r.direction] += amount;
    else if (cov === 'partial') today[r.direction] += amount;
    const b = buckets.get(bucketOf(r.day, q.granularity));
    const dir = r.direction;
    b[dir][r.category] = (b[dir][r.category] || 0n) + amount;
    b[`${dir}Zat`] += amount;
    const ck = category[dir].get(r.category) || { amount: 0n, txs: 0 };
    ck.amount += amount; ck.txs += Number(r.tx_count); category[dir].set(r.category, ck);
    const dk = `${r.category}\u0000${r.detail}`;
    const dv = detail[dir].get(dk) || { amount: 0n, txs: 0 };
    dv.amount += amount; dv.txs += Number(r.tx_count); detail[dir].set(dk, dv);
  }
  const str = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, v.toString()]));
  const series = [...buckets.values()].map(b => {
    if (b.covered === 0) return { date: b.date, coverage: 'none', days: b.days, inZat: null, outZat: null, netZat: null, in: null, out: null };
    return { date: b.date, coverage: b.partial || b.covered < b.days ? 'partial' : 'complete', days: b.days,
      inZat: b.inZat.toString(), outZat: b.outZat.toString(), netZat: (b.inZat - b.outZat).toString(), in: str(b.in), out: str(b.out) };
  });
  const order = dir => (dir === 'in' ? IN_CATEGORIES : OUT_CATEGORIES);
  const categories = dir => order(dir).filter(c => category[dir].has(c)).map(c => ({ category: c,
    amountZat: category[dir].get(c).amount.toString(), txCount: category[dir].get(c).txs }))
    .sort((a, b) => (BigInt(b.amountZat) > BigInt(a.amountZat) ? 1 : BigInt(b.amountZat) < BigInt(a.amountZat) ? -1 : 0));
  const details = dir => [...detail[dir]].filter(([k]) => splitKey(k)[1] !== '')
    .sort(([, a], [, b]) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0)).slice(0, DETAIL_LIMIT)
    .map(([k, v]) => { const [c, d] = splitKey(k); return { category: c, detail: d, label: detailLabel(c, d), amountZat: v.amount.toString(), txCount: v.txs }; });
  const inTotal = [...category.in.values()].reduce((a, v) => a + v.amount, 0n);
  const outTotal = [...category.out.values()].reduce((a, v) => a + v.amount, 0n);
  return {
    success: true, status: st.status, staleReason: st.reason, pool: q.pool, period: q.period, from, to: q.to,
    granularity: q.granularity, unit: 'zatoshi', classifierVersion: CLASSIFIER_VERSION,
    coverage: { fromDate: coverageFrom, throughDate: throughDay, throughHeight: s.through_height, throughHash: s.through_hash,
      throughTime: s.through_time, tipHeight: st.tipHeight, lagBlocks: st.lagBlocks, completeDays: complete, partialDays: partial, uncoveredDays: uncovered },
    totals: uncovered ? null : { inZat: inTotal.toString(), outZat: outTotal.toString(), netZat: (inTotal - outTotal).toString() },
    // Over completed UTC days only, so per-day averages are not diluted by a partial day.
    completeTotals: uncovered ? null : { days: complete, inZat: done.in.toString(), outZat: done.out.toString(), netZat: (done.in - done.out).toString() },
    // The day holding the latest covered block, when it is inside the window.
    partialDay: partial ? { date: throughDay, throughTime: s.through_time, inZat: today.in.toString(),
      outZat: today.out.toString(), netZat: (today.in - today.out).toString() } : null,
    sources: uncovered ? null : categories('in'),
    destinations: uncovered ? null : categories('out'),
    sourceDetails: uncovered ? null : details('in'),
    destinationDetails: uncovered ? null : details('out'),
    series,
  };
}

module.exports = {
  CLASSIFIER_VERSION, POOLS, isPostQuantumAddress, IN_CATEGORIES, OUT_CATEGORIES, DAY_S, REORG_WINDOW, BATCH_DAYS, STALE_LAG_BLOCKS, PERIODS, GRANULARITIES,
  FUNDING_ADDRESSES, apportion, fillMatrix, versionOf, labelMap, classify, readWindow, readState, chainTip, loadContext,
  replaceDays, rebuild, refresh, status, labelsOnlyChange, changedAddresses, labelDeltas, applyDeltas, repairLabels, readLabelSnapshot, PoolSourceQueryError, parseQuery, bucketOf, detailLabel, poolSources, dayOf, addDays,
};
