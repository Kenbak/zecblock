'use strict';
/**
 * Exchange balances (migration 051): ZEC held at labelled exchange and
 * custody wallets, per UTC day.
 *
 * Authority: address_transactions for every address labelled for a named
 * entity, restricted to canonical transactions (block hash matched at its
 * height). A day's delta is received outputs minus spent inputs, so the
 * entity's own moves and change net to zero and a transfer to another
 * labelled entity moves balance between the two. The balance at the end of a
 * day is the sum of every delta up to it, which equals the live transparent
 * balance of those addresses at the latest covered block.
 *
 * Semantics a reader must keep:
 *   - unavailable: migration 051 missing or never built. Never zero.
 *   - stale: labels changed since the rows were written, or the job is behind
 *     the index tip. Values are served but marked.
 *   - the balance covers labelled transparent addresses only. Adding a label
 *     rebuilds history with that wallet's whole past; it is not the entity's
 *     total holdings. Days after through_time are unknown (null).
 */
const store = require('./exchange-flow-store');
const x = require('./exchange-flows');

const DAY_S = store.DAY_S;
const ZERO = BigInt(0);

// Named-entity labels only: `other:*` wallets are never stored.
const named = labels => {
  const addresses = [], entities = [];
  labels.addresses.forEach((a, i) => { if (x.postable(labels.entities[i])) { addresses.push(a); entities.push(labels.entities[i]); } });
  return { addresses, entities };
};

// Deltas per entity and UTC day of the canonical block. The labelled rows are
// read first through the address primary key (MATERIALIZED), then checked
// against transactions/blocks: joining all three directly let the planner
// pick full scans (> 90 s on mainnet against 40 s this way).
const DELTAS = `WITH lab AS (SELECT * FROM unnest($1::text[], $2::text[]) AS l(address, entity)),
  rows AS MATERIALIZED (
    SELECT lab.entity, at.txid, at.block_height, COALESCE(at.value_out, 0) - COALESCE(at.value_in, 0) AS z
    FROM lab JOIN address_transactions at ON at.address = lab.address
    WHERE at.block_height BETWEEN $3 AND $4)
  SELECT r.entity, (to_timestamp(b.timestamp) AT TIME ZONE 'UTC')::date::text AS day, sum(r.z) AS delta
  FROM rows r
  JOIN transactions t ON t.txid = r.txid AND t.block_height = r.block_height
  JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
  WHERE b.timestamp >= $5
  GROUP BY 1, 2
  HAVING sum(r.z) <> 0`;

async function readState(db) {
  const { rows } = await db.query(`SELECT label_version, through_height, through_hash, through_time, rebuilt_at
    FROM exchange_balance_state WHERE id = 1`);
  const s = rows[0];
  return s ? { ...s, through_height: Number(s.through_height), through_time: Number(s.through_time) } : null;
}

async function tableExists(db) {
  const { rows: [r] } = await db.query(`SELECT to_regclass('public.exchange_balance_state') IS NOT NULL AS ok`);
  return Boolean(r?.ok);
}

/**
 * Bring exchange_balance_daily up to the index tip. A missing state or a label
 * change rebuilds every row in one transaction; otherwise the UTC days from
 * the re-read overlap (100 blocks, 1000 after a tip reorg) are replaced.
 */
async function refreshBalances(client, { labels, log = () => {} } = {}) {
  if (!(await tableExists(client))) return { action: 'not-built' };
  const state = await readState(client);
  const tip = await store.chainTip(client);
  if (!tip) return { action: 'no-tip' };
  const lab = named(labels);
  const rebuild = !state || state.label_version !== labels.version;
  let fromDay = null, fromHeight = 0, fromTime = 0;
  if (!rebuild) {
    let from = state.through_height - store.OVERLAP_BLOCKS + 1;
    const { rows: [h] } = await client.query('SELECT hash FROM blocks WHERE height = $1', [state.through_height]);
    if (!h || h.hash !== state.through_hash) from = state.through_height - store.REORG_WINDOW + 1;
    from = Math.max(from, 0);
    const { rows: [b] } = await client.query('SELECT timestamp FROM blocks WHERE height = $1', [from]);
    fromDay = store.dayOf(b ? b.timestamp : state.through_time);
    fromTime = Date.parse(`${fromDay}T00:00:00Z`) / 1000;
    // Block times are not strictly monotonic: start at the lowest height whose
    // block is on or after that day (one day is ~3,456 blocks at 25 s).
    const { rows: [m] } = await client.query(`SELECT COALESCE(min(height), $1) AS height FROM blocks
      WHERE height BETWEEN $2 AND $1 AND timestamp >= $3`, [from, Math.max(from - 20_000, 0), fromTime]);
    fromHeight = Number(m.height);
  }
  const t0 = Date.now();
  const { rows } = lab.addresses.length
    ? await client.query(DELTAS, [lab.addresses, lab.entities, fromHeight, tip.height, fromTime]) : { rows: [] };
  await client.query('BEGIN');
  try {
    if (rebuild) await client.query('DELETE FROM exchange_balance_daily');
    else await client.query('DELETE FROM exchange_balance_daily WHERE day >= $1::date', [fromDay]);
    for (let i = 0; i < rows.length; i += 5000) {
      const chunk = rows.slice(i, i + 5000);
      await client.query(`INSERT INTO exchange_balance_daily (entity, day, delta_zat)
        SELECT * FROM unnest($1::text[], $2::date[], $3::bigint[])`,
      [chunk.map(r => r.entity), chunk.map(r => r.day), chunk.map(r => String(r.delta))]);
    }
    await client.query(`INSERT INTO exchange_balance_state (id, label_version, through_height, through_hash, through_time)
      VALUES (1, $1, $2, $3, $4)
      ON CONFLICT (id) DO UPDATE SET label_version = EXCLUDED.label_version, through_height = EXCLUDED.through_height,
        through_hash = EXCLUDED.through_hash, through_time = EXCLUDED.through_time, updated_at = now()
        ${rebuild ? ', rebuilt_at = now()' : ''}`, [labels.version, tip.height, tip.hash, tip.time]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
  const result = { action: rebuild ? 'rebuilt' : 'incremental', fromDay, fromHeight, to: tip.height, days: rows.length, ms: Date.now() - t0 };
  log(`Balances ${result.action}: ${rows.length} entity-days${rebuild ? '' : ` from ${fromDay} (height ${fromHeight})`} through ${tip.height} in ${result.ms}ms`);
  return result;
}

// ─── Reader ─────────────────────────────────────────────────────────────────

const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_S * 1000).toISOString().slice(0, 10);

/**
 * End-of-day balance of the entity set for every UTC day in [from, to], and
 * each entity's balance at the end of the range. Exact zatoshi decimal
 * strings. Days after the latest covered block are null.
 */
async function exchangeBalances(db, query, { now = Date.now() } = {}) {
  const q = store.parseCounterpartyQuery(query, now);
  if (!(await tableExists(db))) throw new store.ExchangeFlowQueryError('Exchange balances are not available yet', 503, { reason: 'not-built' });
  const state = await readState(db);
  if (!state) throw new store.ExchangeFlowQueryError('Exchange balances are not available yet', 503, { reason: 'not-built' });
  const [live, tip] = await Promise.all([x.loadLabels(db), store.chainTip(db)]);
  const lagBlocks = tip ? tip.height - state.through_height : null;
  const reason = state.label_version !== live.version ? 'labels-changed'
    : lagBlocks == null || lagBlocks > store.STALE_LAG_BLOCKS ? 'behind-tip' : null;
  const ids = q.entity === 'all' ? x.ENTITY_IDS : q.entity === 'exchanges' ? x.EXCHANGE_SET_IDS : [q.entity];
  const throughDay = store.dayOf(state.through_time);
  // One statement: the opening balance and the deltas come from one snapshot.
  const { rows } = await db.query(`
    SELECT entity, NULL::text AS day, sum(delta_zat)::text AS zat FROM exchange_balance_daily
      WHERE day < $1::date AND entity = ANY($3::text[]) GROUP BY entity
    UNION ALL
    SELECT entity, day::text, delta_zat::text FROM exchange_balance_daily
      WHERE day BETWEEN $1::date AND $2::date AND entity = ANY($3::text[])`, [q.from, q.to, ids]);
  const per = new Map(ids.map(id => [id, ZERO]));
  const byDay = new Map();
  for (const r of rows) {
    if (r.day == null) per.set(r.entity, per.get(r.entity) + BigInt(r.zat));
    else byDay.set(r.day, (byDay.get(r.day) ?? []).concat([[r.entity, BigInt(r.zat)]]));
  }
  let total = [...per.values()].reduce((a, v) => a + v, ZERO);
  const days = [];
  for (let d = q.from; d <= q.to; d = addDays(d, 1)) {
    if (d > throughDay) { days.push({ date: d, coverage: 'none', balanceZat: null }); continue; }
    for (const [entity, z] of byDay.get(d) ?? []) { per.set(entity, per.get(entity) + z); total += z; }
    days.push({ date: d, coverage: d === throughDay ? 'partial' : 'complete', balanceZat: total.toString() });
  }
  return {
    success: true, status: reason ? 'stale' : 'ok', staleReason: reason, unit: 'zatoshi', entity: q.entity, from: q.from, to: q.to,
    entities: ids.map(id => ({ id, name: x.ENTITIES[id].name, kind: x.ENTITIES[id].kind })),
    labelVersion: state.label_version, currentLabelVersion: live.version,
    coverage: { throughDate: throughDay, throughHeight: state.through_height, throughHash: state.through_hash, throughTime: state.through_time,
      tipHeight: tip?.height ?? null, lagBlocks },
    // Each entity at the end of the last covered requested day.
    byEntity: ids.map(id => ({ id, balanceZat: q.from > throughDay ? null : per.get(id).toString() })),
    days,
  };
}

module.exports = { DELTAS, readState, refreshBalances, exchangeBalances };
