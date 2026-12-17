'use strict';

/**
 * Post-quantum (Bonsai, NU8) flow summary (migration 057).
 *
 * /api/quantum/stats reports flows into and out of Bonsai coins since NU8 and
 * the Bonsai share of recent blocks. Classifying every Bonsai transaction on
 * each request grows with the Bonsai history (a load test reached about 295k
 * transactions in five hours and hit the statement timeout). Instead
 * server/jobs/refresh-post-quantum-flows.js classifies each block once and
 * stores per-block totals; the API adds them up and classifies live only the
 * few recent canonical blocks the job has not summarised yet.
 *
 * Classifier: server/api/lib/post-quantum-flows.js (classifyTransaction). A
 * change to it must bump VERSION; the job then rebuilds from scratch and the
 * API reports flows as unavailable until it catches up.
 *
 * Rows are keyed by (height, block_hash) and always joined to `blocks` on
 * both, so a reorged block stops counting immediately and its replacement is
 * classified live until the job summarises it. Amounts are exact zatoshis.
 */

const flows = require('../api/lib/post-quantum-flows');

// v2 (migration 059): per-transaction directions, legacy-source amounts and key exposure.
const VERSION = 'pq-flows-v2';
// Blocks re-checked below the summarised tip on every run and read live by the
// API: Zebra never rolls back more than 99 blocks.
const REORG_DEPTH = 100;
// The API classifies at most this many unsummarised blocks live; more means
// the job is building or behind, and flows are reported unavailable.
const MAX_LIVE_BLOCKS = 150;
const BATCH_BLOCKS = 100;

const isMissingTable = (e) => e?.code === '42P01';

async function readState(db) {
  const { rows } = await db.query(
    'SELECT version, coverage_from, through_height, last_run_at FROM post_quantum_flow_state WHERE id = 1');
  const s = rows[0];
  if (!s) return null;
  const num = (v) => (v == null ? null : Number(v));
  return { ...s, coverage_from: num(s.coverage_from), through_height: num(s.through_height) };
}

/** Canonical blocks from `fromHeight` up that have no summary row, oldest first. */
async function unsummarisedBlocks(db, fromHeight, limit) {
  const { rows } = await db.query(`
    SELECT b.height, b.hash, b.timestamp
    FROM blocks b
    WHERE b.height >= $1
      AND NOT EXISTS (SELECT 1 FROM post_quantum_flow_blocks s WHERE s.height = b.height AND s.block_hash = b.hash)
    ORDER BY b.height
    LIMIT $2`, [fromHeight, limit]);
  return rows.map((r) => ({ height: Number(r.height), hash: r.hash, time: Number(r.timestamp) }));
}

/**
 * Classifies the Bonsai transactions of `blocks` ({height, hash, time}).
 * Returns per block: Bonsai transaction count, bytes and non-coinbase fees,
 * amounts per (kind, pool) and the legacy source addresses.
 */
async function classifyBlocks(db, blocks) {
  const byHeight = new Map(blocks.map((b) => [b.height, {
    ...b, bonsaiTxs: 0, bonsaiBytes: 0n, bonsaiFees: 0n, amounts: new Map(), legacy: new Map(), txFlows: [], rows: [],
  }]));
  if (!blocks.length) return [];
  const { rows } = await db.query(flows.BLOCK_FLOW_SQL, [blocks.map((b) => b.height)]);
  for (const row of rows) {
    const block = byHeight.get(Number(row.height));
    if (!block || block.hash !== row.block_hash) continue; // reorged since the block list was read
    block.rows.push(row);
    block.bonsaiTxs += 1;
    block.bonsaiBytes += BigInt(row.size);
    if (!row.is_coinbase) block.bonsaiFees += BigInt(row.fee);
    const flow = flows.classifyTransaction(row);
    for (const kind of flows.KINDS) {
      if (flow[kind] === 0n) continue;
      const pool = (kind === 'fromShielded' || kind === 'toShielded') ? (flow.pool ?? '') : '';
      const key = `${kind}|${pool}`;
      const a = block.amounts.get(key) ?? { kind, pool, zat: 0n, transactions: 0 };
      a.zat += flow[kind];
      a.transactions += 1;
      block.amounts.set(key, a);
    }
    block.txFlows.push({ txid: row.txid, txIndex: Number(row.tx_index), flow: flows.bonsaiFlowOf(row), withShielded: flows.touchesShielded(row) });
    if (flow.fromLegacy > 0n) {
      // The value that entered Bonsai from legacy inputs, split over their
      // addresses in proportion to what each spent (legacy change excluded).
      const sources = (row.legacy_in_by_address ?? []).map((x) => ({ address: x.address, zat: BigInt(x.zat) }));
      const shares = flows.apportion(flow.fromLegacy, sources);
      sources.forEach((src, i) => block.legacy.set(src.address, (block.legacy.get(src.address) ?? 0n) + shares[i]));
    }
  }
  return [...byHeight.values()];
}

// ─── Writer (job only) ──────────────────────────────────────────────────────

async function firstBonsaiHeight(db) {
  const { rows } = await db.query(`
    SELECT MIN(t.block_height) AS h
    FROM transaction_outputs o
    JOIN transactions t ON t.txid = o.txid
    JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
    WHERE o.script_type = 'pq_bonsai'`);
  return rows[0]?.h == null ? null : Number(rows[0].h);
}

async function tipHeight(db) {
  const { rows } = await db.query('SELECT MAX(height) AS h FROM blocks');
  return rows[0]?.h == null ? null : Number(rows[0].h);
}

/** Starts the summary over: no Bonsai coin exists below `coverageFrom`. */
async function reset(client, coverageFrom) {
  await client.query('BEGIN');
  try {
    await client.query('DELETE FROM post_quantum_flow_amounts');
    await client.query('DELETE FROM post_quantum_legacy_sources');
    await client.query('DELETE FROM post_quantum_tx_flows');
    await client.query('DELETE FROM post_quantum_flow_blocks');
    await client.query(`UPDATE post_quantum_flow_state SET version = $1, coverage_from = $2,
      through_height = $3, updated_at = now() WHERE id = 1`, [VERSION, coverageFrom, coverageFrom - 1]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  }
}

/**
 * For each legacy source {address, height}: whether the address's public key
 * was already on-chain before that block, through an earlier spend or a key
 * in an earlier output script (transparent_key_exposures). Moving such coins
 * into Bonsai takes them out of reach of a key-recovering attacker; moving a
 * never-spent address's coins exposes its key only in the same transaction.
 */
async function keysExposedBefore(db, sources) {
  if (!sources.length) return [];
  const { rows } = await db.query(`
    SELECT s.i,
           EXISTS (SELECT 1 FROM transaction_inputs i JOIN transactions t ON t.txid = i.txid
                   WHERE i.address = s.address AND t.block_height < s.h)
           OR EXISTS (SELECT 1 FROM transparent_key_exposures e JOIN transactions t ON t.txid = e.txid
                   WHERE e.derived_address = s.address AND t.block_height < s.h) AS exposed
    FROM unnest($1::text[], $2::int[]) WITH ORDINALITY AS s(address, h, i)`,
  [sources.map((l) => l.address), sources.map((l) => l.height)]);
  const out = new Array(sources.length).fill(false);
  for (const r of rows) out[Number(r.i) - 1] = r.exposed === true;
  return out;
}

/** Replaces the summary rows of the classified blocks' heights in one transaction. */
async function writeBlocks(client, classified) {
  const heights = classified.map((b) => b.height);
  const amounts = classified.flatMap((b) => [...b.amounts.values()].map((a) => ({ ...a, height: b.height, hash: b.hash })));
  const legacy = classified.flatMap((b) => [...b.legacy].map(([address, zat]) => ({ address, zat, height: b.height, hash: b.hash })));
  const txFlows = classified.flatMap((b) => b.txFlows.map((f) => ({ ...f, height: b.height, hash: b.hash })));
  const exposed = await keysExposedBefore(client, legacy);
  await client.query('BEGIN');
  try {
    for (const table of ['post_quantum_flow_amounts', 'post_quantum_legacy_sources', 'post_quantum_tx_flows', 'post_quantum_flow_blocks']) {
      await client.query(`DELETE FROM ${table} WHERE height = ANY($1::int[])`, [heights]);
    }
    await client.query(`
      INSERT INTO post_quantum_flow_blocks (height, block_hash, block_time, bonsai_txs, bonsai_bytes, bonsai_fees_zat)
      SELECT * FROM unnest($1::int[], $2::text[], $3::bigint[], $4::int[], $5::bigint[], $6::bigint[])`, [
      heights, classified.map((b) => b.hash), classified.map((b) => b.time), classified.map((b) => b.bonsaiTxs),
      classified.map((b) => b.bonsaiBytes.toString()), classified.map((b) => b.bonsaiFees.toString()),
    ]);
    if (amounts.length) {
      await client.query(`
        INSERT INTO post_quantum_flow_amounts (height, block_hash, kind, pool, amount_zat, tx_count)
        SELECT * FROM unnest($1::int[], $2::text[], $3::text[], $4::text[], $5::bigint[], $6::int[])`, [
        amounts.map((a) => a.height), amounts.map((a) => a.hash), amounts.map((a) => a.kind), amounts.map((a) => a.pool),
        amounts.map((a) => a.zat.toString()), amounts.map((a) => a.transactions),
      ]);
    }
    if (legacy.length) {
      await client.query(`
        INSERT INTO post_quantum_legacy_sources (height, block_hash, address, amount_zat, key_was_exposed)
        SELECT * FROM unnest($1::int[], $2::text[], $3::text[], $4::bigint[], $5::boolean[])`, [
        legacy.map((l) => l.height), legacy.map((l) => l.hash), legacy.map((l) => l.address),
        legacy.map((l) => l.zat.toString()), legacy.map((_, i) => exposed[i]),
      ]);
    }
    if (txFlows.length) {
      await client.query(`
        INSERT INTO post_quantum_tx_flows (height, block_hash, txid, tx_index, flow, with_shielded)
        SELECT * FROM unnest($1::int[], $2::text[], $3::text[], $4::int[], $5::text[], $6::boolean[])
        ON CONFLICT DO NOTHING`, [
        txFlows.map((f) => f.height), txFlows.map((f) => f.hash), txFlows.map((f) => f.txid),
        txFlows.map((f) => f.txIndex), txFlows.map((f) => f.flow), txFlows.map((f) => f.withShielded),
      ]);
    }
    await client.query(`UPDATE post_quantum_flow_state SET through_height = GREATEST(through_height, $1),
      last_run_at = now(), updated_at = now() WHERE id = 1`, [Math.max(...heights)]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  }
}

/**
 * Summarises every canonical block not summarised yet, from REORG_DEPTH below
 * the summarised tip (so a reorged block is replaced), in batches. Does
 * nothing before the first Bonsai coin; starts over when the classifier
 * VERSION changed. Stops after `maxBlocks`; the next run continues.
 */
async function refresh(client, { log = () => {}, maxBlocks = 20_000, batchBlocks = BATCH_BLOCKS } = {}) {
  let state = await readState(client);
  if (!state) throw new Error('post_quantum_flow_state has no row; apply migration 057');
  // Finding the first Bonsai coin and probing new blocks read the indexer's
  // partial Bonsai indexes (Rust migration 054); without them it scans every output.
  const { rows: idx } = await client.query("SELECT to_regclass('public.idx_transaction_outputs_bonsai_history') AS i");
  if (!idx[0].i) throw new Error('Bonsai indexes missing; apply indexer migration 054 first');
  if (state.version !== VERSION || state.coverage_from == null) {
    // Coverage starts only once a Bonsai coin exists, REORG_DEPTH below the
    // first one: a reorg (or a devnet rebuilt from a copied chain) can still
    // move it that far down. Until then the API computes live, which is free
    // without Bonsai coins.
    const first = await firstBonsaiHeight(client);
    if (first == null) {
      await client.query('UPDATE post_quantum_flow_state SET last_run_at = now() WHERE id = 1');
      log('No Bonsai coin yet; nothing to summarise');
      return { blocks: 0, bonsaiTxs: 0, throughHeight: null };
    }
    const from = Math.max(0, first - REORG_DEPTH);
    log(`Reset to ${VERSION}: first Bonsai coin at ${first}, coverage from height ${from}`);
    await reset(client, from);
    state = await readState(client);
  }
  let done = 0;
  let bonsaiTxs = 0;
  while (done < maxBlocks) {
    const from = Math.max(state.coverage_from, state.through_height - REORG_DEPTH);
    const blocks = await unsummarisedBlocks(client, from, Math.min(batchBlocks, maxBlocks - done));
    if (!blocks.length) break;
    const classified = await classifyBlocks(client, blocks);
    await writeBlocks(client, classified);
    done += blocks.length;
    bonsaiTxs += classified.reduce((s, b) => s + b.bonsaiTxs, 0);
    state = await readState(client);
    log(`Summarised ${blocks[0].height}-${blocks[blocks.length - 1].height}: ${blocks.length} blocks, through ${state.through_height}`);
  }
  await client.query('UPDATE post_quantum_flow_state SET last_run_at = now() WHERE id = 1');
  return { blocks: done, bonsaiTxs, throughHeight: state.through_height };
}

// ─── Reader (API) ───────────────────────────────────────────────────────────

/**
 * Flows since NU8 and per-block Bonsai stats for the last `window` blocks,
 * from the summary plus live classification of unsummarised blocks.
 *
 * Returns null when the summary has never been built (table missing or job
 * not run): the caller computes live, which costs nothing before NU8.
 * Returns { status: 'building' } with blockSpace only when more than
 * MAX_LIVE_BLOCKS blocks are unsummarised.
 */
async function readQuantumSummary(db, { window = 200 } = {}) {
  let state;
  try { state = await readState(db); } catch (e) { if (isMissingTable(e)) return null; throw e; }
  if (!state || state.version !== VERSION || state.coverage_from == null) return null;

  const liveFrom = Math.max(state.coverage_from, state.through_height - REORG_DEPTH);
  const pending = await unsummarisedBlocks(db, liveFrom, MAX_LIVE_BLOCKS + 1);
  const building = pending.length > MAX_LIVE_BLOCKS;
  // While building, classify live only the unsummarised blocks of the window.
  const live = await classifyBlocks(db, building ? await unsummarisedWindow(db, window, state.coverage_from) : pending);
  const liveByKey = new Map(live.map((b) => [`${b.height}:${b.hash}`, b]));

  const blockSpace = await readBlockSpace(db, window, state.coverage_from, liveByKey);
  if (building) {
    return { status: 'building', coverage: { from: state.coverage_from, summarisedThrough: state.through_height, pendingBlocks: `>${MAX_LIVE_BLOCKS}` }, blockSpace };
  }

  const acc = flows.newFlows();
  const [daily, legacy] = await Promise.all([
    db.query(`
      SELECT to_char(to_timestamp(s.block_time) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
             a.kind, a.pool, SUM(a.amount_zat)::text AS zat, SUM(a.tx_count)::bigint AS txs
      FROM post_quantum_flow_amounts a
      JOIN post_quantum_flow_blocks s ON s.height = a.height AND s.block_hash = a.block_hash
      JOIN blocks b ON b.height = a.height AND b.hash = a.block_hash
      GROUP BY 1, 2, 3`),
    db.query(`
      SELECT COUNT(*)::bigint AS n FROM (
        SELECT l.address FROM post_quantum_legacy_sources l
        JOIN blocks b ON b.height = l.height AND b.hash = l.block_hash
        UNION
        SELECT unnest($1::text[])
      ) x`, [live.flatMap((b) => [...b.legacy.keys()])]),
  ]);
  for (const r of daily.rows) {
    flows.addAmount(acc, { date: r.date, kind: r.kind, pool: r.pool || null, zat: BigInt(r.zat), transactions: Number(r.txs) });
  }
  for (const b of live) for (const row of b.rows) flows.addTransaction(acc, row);
  return {
    status: 'ok',
    coverage: { from: state.coverage_from, summarisedThrough: state.through_height, liveBlocks: live.length },
    flows: flows.finishFlows(acc, Number(legacy.rows[0].n)),
    blockSpace,
  };
}

/** Unsummarised canonical blocks among the last `window`, at or above coverageFrom. */
async function unsummarisedWindow(db, window, coverageFrom) {
  const tip = await tipHeight(db);
  if (tip == null) return [];
  return unsummarisedBlocks(db, Math.max(coverageFrom, tip - window + 1), window);
}

/**
 * Bytes, fees and transactions of the last `window` canonical blocks, split
 * into Bonsai transactions and the rest. Bonsai figures come from the summary
 * (or `liveByKey` for unsummarised blocks); blocks below coverageFrom hold no
 * Bonsai coin.
 */
async function readBlockSpace(db, window, coverageFrom, liveByKey) {
  const { rows } = await db.query(`
    WITH recent AS (SELECT height, hash FROM blocks ORDER BY height DESC LIMIT $1)
    SELECT r.height, r.hash,
           COUNT(t.txid) AS txs,
           COALESCE(SUM(t.size), 0)::bigint AS bytes,
           COALESCE(SUM(t.fee) FILTER (WHERE NOT t.is_coinbase), 0)::text AS fees,
           s.bonsai_txs, s.bonsai_bytes, s.bonsai_fees_zat::text AS bonsai_fees
    FROM recent r
    JOIN transactions t ON t.block_height = r.height AND t.block_hash = r.hash
    LEFT JOIN post_quantum_flow_blocks s ON s.height = r.height AND s.block_hash = r.hash
    GROUP BY r.height, r.hash, s.bonsai_txs, s.bonsai_bytes, s.bonsai_fees_zat
    ORDER BY r.height`, [window]);
  return rows.map((r) => {
    const height = Number(r.height);
    const live = liveByKey.get(`${height}:${r.hash}`);
    let bonsai;
    if (r.bonsai_txs != null) bonsai = { txs: Number(r.bonsai_txs), bytes: Number(r.bonsai_bytes), fees: r.bonsai_fees };
    else if (live) bonsai = { txs: live.bonsaiTxs, bytes: Number(live.bonsaiBytes), fees: live.bonsaiFees.toString() };
    else bonsai = { txs: 0, bytes: 0, fees: '0' }; // below coverageFrom: no Bonsai coin existed
    return {
      height,
      transactions: Number(r.txs),
      bonsaiTransactions: bonsai.txs,
      bytes: Number(r.bytes),
      bonsaiBytes: bonsai.bytes,
      feesZat: r.fees,
      bonsaiFeesZat: bonsai.fees,
    };
  });
}

/**
 * Canonical blocks the summary has not reached yet (at most MAX_LIVE_BLOCKS),
 * for list filters that read post_quantum_tx_flows and check the rest live.
 * Null when the summary is missing, of another version, or further behind.
 */
async function unsummarisedHeights(db) {
  let state;
  try { state = await readState(db); } catch (e) { if (isMissingTable(e)) return null; throw e; }
  if (!state || state.version !== VERSION || state.coverage_from == null) return null;
  const pending = await unsummarisedBlocks(db, Math.max(state.coverage_from, state.through_height - REORG_DEPTH), MAX_LIVE_BLOCKS + 1);
  return pending.length > MAX_LIVE_BLOCKS ? null : pending.map((b) => b.height);
}

module.exports = {
  VERSION, REORG_DEPTH, MAX_LIVE_BLOCKS,
  refresh, readQuantumSummary, unsummarisedHeights, keysExposedBefore,
  // exported for tests
  classifyBlocks, readState, readBlockSpace,
};
