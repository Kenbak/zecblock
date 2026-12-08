'use strict';
/**
 * Exchange flow traces (migration 050): one step beyond each classified event.
 *
 * Withdrawals are followed forward for TRACE_WINDOW_S from the withdrawal
 * block. Each output paid to an address outside the entity is
 *   - shielded: in the share its spending transaction moved into a shielded
 *     pool, apportioned by that transaction's transparent inputs;
 *   - moved: the rest of an output spent inside the window;
 *   - held: an output not spent inside the window;
 *   - post_quantum: an output paid to a post-quantum (Bonsai, NU8) address,
 *     whatever happens to it next.
 * Value the withdrawal itself sent into a shielded pool is shielded.
 * Deposits are followed back one step and split over the deposit amount by
 * source: shielded (value leaving a pool in that transaction), mining
 * (transparent inputs spending a coinbase output), post_quantum (Bonsai
 * inputs) and transparent (the rest).
 *
 * Every split is exact: an event's categories sum to its amount_zat. Rows are
 * written once an event is final for tracing (a withdrawal older than the
 * window, a deposit deeper than the re-read overlap) and are dropped by the
 * foreign-key cascade whenever the event is rewritten, then traced again.
 */
const store = require('./exchange-flow-store');
const x = require('./exchange-flows');

const TRACE_WINDOW_S = 7 * 86400;
const TRACE_BATCH = 2000;
const WITHDRAWAL_CATEGORIES = ['shielded', 'post_quantum', 'moved', 'held'];
const DEPOSIT_CATEGORIES = ['shielded', 'mining', 'post_quantum', 'transparent'];
const isPostQuantumAddress = a => /^(tu1|tutest1|turegtest1)/.test(a || '');

const ZERO = BigInt(0);
const big = v => BigInt(v ?? 0);
const min = (a, b) => (a < b ? a : b);

/**
 * Split `amount` over `weights` (bigints, same order) exactly: floor shares,
 * then the remaining zatoshis to the largest remainders, ties to the earlier
 * key. All-zero weights put everything on `fallback`.
 */
function apportion(amount, weights, fallback) {
  const keys = Object.keys(weights);
  const total = keys.reduce((a, k) => a + weights[k], ZERO);
  const out = Object.fromEntries(keys.map(k => [k, ZERO]));
  if (amount <= ZERO) return out;
  if (total <= ZERO) { out[fallback] = amount; return out; }
  let given = ZERO;
  const rest = keys.map((k, i) => {
    const num = amount * weights[k];
    out[k] = num / total;
    given += out[k];
    return { k, r: num % total, i };
  }).sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : a.i - b.i));
  for (let j = 0; given < amount; j++, given++) out[rest[j % rest.length].k] += BigInt(1);
  return out;
}

/**
 * One withdrawal. `valueBalance` is its own net pool value balance (negative:
 * value it sent into a pool). `outputs` are its outputs to addresses outside
 * the entity: { value, spentTime (null if unspent or not spent on the
 * canonical chain), spendValueBalance, spendTransparentIn }. Missing data can
 * only read as held, never as shielded.
 */
function traceWithdrawal({ amountZat, blockTime, valueBalance, outputs }) {
  const amount = big(amountZat);
  const deadline = Number(blockTime) + TRACE_WINDOW_S;
  let shielded = ZERO, moved = ZERO, held = ZERO, postQuantum = ZERO;
  for (const o of outputs) {
    const v = big(o.value);
    if (o.postQuantum) { postQuantum += v; continue; }
    if (o.spentTime == null || Number(o.spentTime) > deadline) { held += v; continue; }
    const vb = big(o.spendValueBalance), tin = big(o.spendTransparentIn);
    const intoPool = vb < ZERO ? -vb : ZERO;
    const part = tin > ZERO ? (v * min(intoPool, tin)) / tin : ZERO;
    shielded += part;
    moved += v - part;
  }
  // What the withdrawal itself sent into a pool (classifier: amount = outside outputs + that).
  const vb = big(valueBalance);
  const direct = vb < ZERO ? min(-vb, amount) : ZERO;
  return apportion(amount, { shielded: shielded + direct, post_quantum: postQuantum, moved, held }, 'held');
}

/** One deposit: { amountZat, valueBalance, miningIn, otherIn } of its transaction. */
function traceDeposit({ amountZat, valueBalance, miningIn, otherIn, postQuantumIn }) {
  const vb = big(valueBalance);
  return apportion(big(amountZat), { shielded: vb > ZERO ? vb : ZERO, mining: big(miningIn), post_quantum: big(postQuantumIn),
    transparent: big(otherIn) }, 'transparent');
}

const VB = t => `(COALESCE(${t}.value_balance_sapling,0) + COALESCE(${t}.value_balance_orchard,0) + COALESCE(${t}.value_balance_ironwood,0))`;

async function tracesTableExists(db) {
  const { rows: [r] } = await db.query("SELECT to_regclass('public.exchange_flow_traces') IS NOT NULL AS ok");
  return Boolean(r?.ok);
}

async function pendingEvents(client, cutoffTime, cutoffHeight, limit, fromHeight = 0) {
  const { rows } = await client.query(`SELECT f.txid, f.entity, f.direction, f.amount_zat::text AS amount_zat, f.block_time, f.block_height, f.day::text AS day
    FROM exchange_flows f
    WHERE ((f.direction = 'withdrawal' AND f.block_time <= $1::bigint) OR (f.direction = 'deposit' AND f.block_height <= $2::int))
      AND f.block_height >= $4::int
      AND NOT EXISTS (SELECT 1 FROM exchange_flow_traces t WHERE t.txid = f.txid AND t.entity = f.entity AND t.direction = f.direction)
    ORDER BY f.block_height, f.txid, f.entity, f.direction
    LIMIT $3`, [cutoffTime, cutoffHeight, limit, fromHeight]);
  return rows;
}

async function withdrawalOutputs(client, events) {
  if (!events.length) return new Map();
  // Outputs to addresses that are not the entity's own wallets; the spend must
  // be canonical and must really consume this output (no stale spend link).
  // Every step is a LATERAL ... OFFSET 0 keyed lookup: without the fences the
  // planner turns large batches into full joins over the transaction tables
  // (measured 35-44 s on a 760k-output fixture; production is ~250x larger).
  const { rows } = await client.query(`WITH w AS MATERIALIZED (SELECT * FROM unnest($1::text[], $2::text[]) AS w(txid, entity))
    SELECT w.txid, w.entity, o.address, o.value::text AS value, s.block_time AS spent_time, s.vb AS spend_vb, s.tin AS spend_tin
    FROM w
    CROSS JOIN LATERAL (
      SELECT txid, vout_index, address, value, spent, spent_txid FROM transaction_outputs
      WHERE txid = w.txid AND value > 0 OFFSET 0
    ) o
    LEFT JOIN LATERAL (SELECT entity FROM exchange_flow_labels WHERE address = o.address OFFSET 0) l ON true
    LEFT JOIN LATERAL (
      SELECT t.txid, t.block_time, ${VB('t')}::text AS vb,
        (SELECT COALESCE(sum(i.value), 0) FROM transaction_inputs i WHERE i.txid = t.txid)::text AS tin
      FROM transactions t
      WHERE o.spent IS TRUE AND t.txid = o.spent_txid
        AND EXISTS (SELECT 1 FROM blocks b WHERE b.height = t.block_height AND b.hash = t.block_hash)
        AND EXISTS (SELECT 1 FROM transaction_inputs i2 WHERE i2.txid = t.txid AND i2.prev_txid = o.txid AND i2.prev_vout = o.vout_index)
      LIMIT 1 OFFSET 0
    ) s ON true
    WHERE l.entity IS NULL`, [events.map(e => e.txid), events.map(e => e.entity)]);
  const { rows: own } = await client.query(`SELECT t.txid, ${VB('t')}::text AS vb FROM transactions t WHERE t.txid = ANY($1::text[])`,
    [[...new Set(events.map(e => e.txid))]]);
  const byEvent = new Map();
  byEvent.vb = new Map(own.map(r => [r.txid, r.vb]));
  for (const r of rows) {
    const k = `${r.txid}|${r.entity}`;
    if (!byEvent.has(k)) byEvent.set(k, []);
    byEvent.get(k).push({ value: r.value, postQuantum: isPostQuantumAddress(r.address), spentTime: r.spent_time == null ? null : Number(r.spent_time), spendValueBalance: r.spend_vb, spendTransparentIn: r.spend_tin });
  }
  return byEvent;
}

async function depositSources(client, txids) {
  if (!txids.length) return new Map();
  const { rows } = await client.query(`WITH d AS MATERIALIZED (SELECT DISTINCT unnest($1::text[]) AS txid)
    SELECT d.txid, ${VB('t')}::text AS vb,
      (SELECT COALESCE(sum(i.value) FILTER (WHERE p.is_coinbase IS TRUE), 0)::text
         FROM transaction_inputs i LEFT JOIN transactions p ON p.txid = i.prev_txid WHERE i.txid = d.txid) AS mining_in,
      (SELECT COALESCE(sum(i.value) FILTER (WHERE p.is_coinbase IS NOT TRUE AND COALESCE(i.address, '') !~ '^(tu1|tutest1|turegtest1)'), 0)::text
         FROM transaction_inputs i LEFT JOIN transactions p ON p.txid = i.prev_txid WHERE i.txid = d.txid) AS other_in,
      (SELECT COALESCE(sum(i.value) FILTER (WHERE p.is_coinbase IS NOT TRUE AND i.address ~ '^(tu1|tutest1|turegtest1)'), 0)::text
         FROM transaction_inputs i LEFT JOIN transactions p ON p.txid = i.prev_txid WHERE i.txid = d.txid) AS pq_in
    FROM d CROSS JOIN LATERAL (SELECT * FROM transactions WHERE txid = d.txid LIMIT 1 OFFSET 0) t`, [txids]);
  return new Map(rows.map(r => [r.txid, r]));
}

async function writeTraces(client, rows) {
  if (!rows.length) return 0;
  const { rowCount } = await client.query(`INSERT INTO exchange_flow_traces (txid, entity, direction, category, day, amount_zat)
    SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::date[], $6::bigint[])
    ON CONFLICT DO NOTHING`, [rows.map(r => r.txid), rows.map(r => r.entity), rows.map(r => r.direction),
    rows.map(r => r.category), rows.map(r => r.day), rows.map(r => r.amount)]);
  return rowCount;
}

/**
 * Trace events that are final for tracing and have no trace yet, oldest
 * first, in batches until `budgetMs` runs out. Safe to call every run: it
 * resumes the backfill and then keeps up with new matured events.
 */
async function traceEvents(client, { budgetMs = 120_000, batch = TRACE_BATCH, now = Date.now } = {}) {
  if (!(await tracesTableExists(client))) return { action: 'not-migrated', events: 0 };
  const state = await store.readState(client);
  if (!state?.ready || state.rebuild_label_version) return { action: 'not-ready', events: 0 };
  const cutoffTime = Number(state.through_time) - TRACE_WINDOW_S;
  const cutoffHeight = Number(state.through_height) - store.OVERLAP_BLOCKS;
  const started = now();
  let events = 0, rows = 0, batches = 0, more = false;
  // Each run starts from the bottom, so events re-queued by a rewrite anywhere
  // are found; within a run, later batches resume at the last traced height.
  let fromHeight = 0;
  // At least one batch per call, then more while the budget lasts.
  do {
    const pending = await pendingEvents(client, cutoffTime, cutoffHeight, batch, fromHeight);
    if (!pending.length) break;
    const withdrawals = pending.filter(e => e.direction === 'withdrawal');
    const deposits = pending.filter(e => e.direction === 'deposit');
    const outputs = await withdrawalOutputs(client, withdrawals);
    const sources = await depositSources(client, deposits.map(e => e.txid));
    const out = [];
    const push = (e, split) => {
      for (const [category, amount] of Object.entries(split)) {
        if (amount > ZERO) out.push({ txid: e.txid, entity: e.entity, direction: e.direction, category, day: e.day, amount: amount.toString() });
      }
    };
    for (const e of withdrawals) {
      push(e, traceWithdrawal({ amountZat: e.amount_zat, blockTime: e.block_time, valueBalance: outputs.vb?.get(e.txid),
        outputs: outputs.get(`${e.txid}|${e.entity}`) ?? [] }));
    }
    for (const e of deposits) {
      const s = sources.get(e.txid);
      push(e, traceDeposit({ amountZat: e.amount_zat, valueBalance: s?.vb, miningIn: s?.mining_in, otherIn: s?.other_in, postQuantumIn: s?.pq_in }));
    }
    rows += await writeTraces(client, out);
    events += pending.length;
    batches++;
    fromHeight = Number(pending[pending.length - 1].block_height);
    more = pending.length === batch;
    if (!more) break;
  } while (now() - started < budgetMs);
  return { action: 'traced', events, rows, batches, more, cutoffTime, cutoffHeight };
}

// ─── Reader ─────────────────────────────────────────────────────────────────

const emptySide = keys => Object.fromEntries([...keys, 'pending'].map(k => [k, { zat: ZERO, count: 0 }]));
const sideOut = side => Object.fromEntries(Object.entries(side).map(([k, v]) => [k, { zat: v.zat.toString(), count: v.count }]));

/**
 * What happened next to exchange withdrawals and where deposits came from,
 * over a UTC-day range: exact sums per category, for the entity set and per
 * entity. Events not traced yet are reported as pending, never as zero.
 */
async function flowTraces(db, query, { now = Date.now() } = {}) {
  const q = store.parseCounterpartyQuery(query, now);
  const st = await store.status(db);
  if (st.status === 'unavailable') throw new store.ExchangeFlowQueryError('Exchange flow history is not available yet', 503, { reason: st.reason });
  if (!(await tracesTableExists(db))) throw new store.ExchangeFlowQueryError('Exchange flow traces are not available yet', 503, { reason: 'not-built' });
  const s = st.state, fromDay = store.dayOf(s.coverage_from_time), throughDay = store.dayOf(s.through_time);
  const ids = q.entity === 'all' ? x.ENTITY_IDS : q.entity === 'exchanges' ? x.EXCHANGE_SET_IDS : [q.entity];
  const range = q.to < fromDay || q.from > throughDay ? 'none' : q.from >= fromDay && q.to < throughDay ? 'complete' : 'partial';
  const uncovered = q.from < fromDay || q.to > throughDay;
  const base = {
    success: true, status: st.status, staleReason: st.reason, unit: 'zatoshi', entity: q.entity, from: q.from, to: q.to,
    entities: ids.map(id => ({ id, name: x.ENTITIES[id].name, kind: x.ENTITIES[id].kind })),
    windowDays: TRACE_WINDOW_S / 86400, categories: { withdrawals: WITHDRAWAL_CATEGORIES, deposits: DEPOSIT_CATEGORIES },
    labelVersion: s.label_version, currentLabelVersion: st.currentLabelVersion,
    coverage: { fromDate: fromDay, throughDate: throughDay, throughHeight: s.through_height, throughHash: s.through_hash,
      throughTime: s.through_time, tipHeight: st.tipHeight, lagBlocks: st.lagBlocks, range },
  };
  if (uncovered) return { ...base, totals: null, byEntity: null };
  const fromS = Date.parse(`${q.from}T00:00:00Z`) / 1000, toS = Date.parse(`${q.to}T00:00:00Z`) / 1000 + store.DAY_S;
  // One statement, so traced and pending come from one snapshot: a trace
  // batch committing between two separate reads could drop an event from
  // both buckets or count it in both.
  const { rows } = await db.query(`
    SELECT entity, direction, category, sum(zat)::text AS zat, sum(n)::int AS n FROM (
      SELECT entity, direction, category, sum(amount_zat) AS zat, count(*) AS n
        FROM exchange_flow_traces WHERE day BETWEEN $1::date AND $2::date AND entity = ANY($5::text[])
        GROUP BY entity, direction, category
      UNION ALL
      SELECT f.entity, f.direction, 'pending', sum(f.amount_zat), count(*)
        FROM exchange_flows f
        WHERE f.block_time >= $3::bigint AND f.block_time < $4::bigint AND f.entity = ANY($5::text[])
          AND NOT EXISTS (SELECT 1 FROM exchange_flow_traces t WHERE t.txid = f.txid AND t.entity = f.entity AND t.direction = f.direction)
        GROUP BY f.entity, f.direction
    ) u GROUP BY entity, direction, category`, [q.from, q.to, fromS, toS, ids]);
  const blank = () => ({ withdrawals: emptySide(WITHDRAWAL_CATEGORIES), deposits: emptySide(DEPOSIT_CATEGORIES) });
  const totals = blank();
  const per = new Map(ids.map(id => [id, blank()]));
  const add = (entity, direction, key, zat, n) => {
    const side = direction === 'deposit' ? 'deposits' : 'withdrawals';
    for (const target of [totals, per.get(entity)]) {
      target[side][key].zat += BigInt(zat);
      target[side][key].count += n;
    }
  };
  for (const r of rows) add(r.entity, r.direction, r.category, r.zat, r.n);
  const out = t => ({ withdrawals: sideOut(t.withdrawals), deposits: sideOut(t.deposits) });
  return { ...base, totals: out(totals), byEntity: ids.map(id => ({ id, ...out(per.get(id)) })) };
}

module.exports = { TRACE_WINDOW_S, TRACE_BATCH, WITHDRAWAL_CATEGORIES, DEPOSIT_CATEGORIES,
  apportion, traceWithdrawal, traceDeposit, traceEvents, flowTraces };
