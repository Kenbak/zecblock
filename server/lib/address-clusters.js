'use strict';
// Address groups by common-input ownership: addresses spent together in one
// transaction were signed for together. Groups only ever grow or merge, so new
// blocks can be added without rebuilding the tables.

const STATE_KEY = 'address_clusters_through_height';

/** Sets of co-spent addresses in a height range, merged where they overlap. */
async function readCospends(db, from, to) {
  const { rows } = await db.query(
    `SELECT array_agg(DISTINCT i.address) AS addresses
     FROM transactions t JOIN transaction_inputs i ON i.txid = t.txid
     WHERE t.block_height BETWEEN $1 AND $2 AND t.vin_count > 1 AND i.address IS NOT NULL
     GROUP BY i.txid HAVING COUNT(DISTINCT i.address) > 1`,
    [from, to]
  );
  return rows.map((row) => row.addresses);
}

/** Merge overlapping lists of keys. */
function mergeSets(lists) {
  const parent = new Map();
  const find = (key) => {
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root);
    while (parent.get(key) !== root) { const next = parent.get(key); parent.set(key, root); key = next; }
    return root;
  };
  for (const list of lists) {
    for (const key of list) if (!parent.has(key)) parent.set(key, key);
    for (const key of list) parent.set(find(key), find(list[0]));
  }
  const sets = new Map();
  for (const key of parent.keys()) {
    const root = find(key);
    if (!sets.has(root)) sets.set(root, []);
    sets.get(root).push(key);
  }
  return [...sets.values()];
}

/**
 * Decide the stored changes for new co-spends. `known` maps address -> cluster id,
 * `sizes` cluster id -> member count. The largest existing group keeps its id.
 */
function planMerge(cospends, known, sizes, nextId) {
  // Two addresses already in one group must connect their sets as well.
  const lists = cospends.map((addresses) => addresses.flatMap((address) => (
    known.has(address) ? [`a${address}`, `c${known.get(address)}`] : [`a${address}`])));
  const plan = { inserts: [], moves: [], counts: [] };
  for (const set of mergeSets(lists)) {
    const ids = set.filter((key) => key[0] === 'c').map((key) => Number(key.slice(1)))
      .sort((a, b) => sizes.get(b) - sizes.get(a) || a - b);
    const added = set.filter((key) => key[0] === 'a').map((key) => key.slice(1)).filter((address) => !known.has(address));
    if (ids.length === 1 && added.length === 0) continue;
    const target = ids[0] ?? nextId++;
    for (const id of ids.slice(1)) plan.moves.push([id, target]);
    for (const address of added) plan.inserts.push([address, target]);
    plan.counts.push([target, ids.reduce((sum, id) => sum + sizes.get(id), 0) + added.length]);
  }
  return plan;
}

const column = (rows, index) => rows.map((row) => row[index]);

/** Store one height range and its progress together, so readers never see part of it. */
async function applyCospends(client, cospends, through) {
  await client.query('BEGIN');
  try {
    const addresses = [...new Set(cospends.flat())];
    const { rows } = await client.query('SELECT address, cluster_id FROM address_clusters WHERE address = ANY($1::text[])', [addresses]);
    const known = new Map(rows.map((row) => [row.address, Number(row.cluster_id)]));
    const ids = [...new Set(known.values())];
    const { rows: meta } = await client.query('SELECT cluster_id, member_count FROM address_cluster_meta WHERE cluster_id = ANY($1::bigint[])', [ids]);
    const sizes = new Map(meta.map((row) => [Number(row.cluster_id), Number(row.member_count)]));
    for (const id of ids) if (!sizes.has(id)) throw new Error(`Cluster ${id} has members but no size`);
    const { rows: [{ next }] } = await client.query('SELECT COALESCE(MAX(cluster_id), 0) + 1 AS next FROM address_cluster_meta');
    const plan = planMerge(cospends, known, sizes, Number(next));
    if (plan.moves.length > 0) {
      const moves = [column(plan.moves, 0), column(plan.moves, 1)];
      await client.query(
        `UPDATE address_clusters c SET cluster_id = m.target, updated_at = NOW()
         FROM unnest($1::bigint[], $2::bigint[]) AS m(source, target) WHERE c.cluster_id = m.source`, moves);
      await client.query('DELETE FROM address_cluster_meta WHERE cluster_id = ANY($1::bigint[])', [moves[0]]);
    }
    if (plan.inserts.length > 0) {
      await client.query('INSERT INTO address_clusters (address, cluster_id) SELECT * FROM unnest($1::text[], $2::bigint[])',
        [column(plan.inserts, 0), column(plan.inserts, 1)]);
    }
    if (plan.counts.length > 0) {
      await client.query(
        `INSERT INTO address_cluster_meta (cluster_id, member_count) SELECT * FROM unnest($1::bigint[], $2::int[])
         ON CONFLICT (cluster_id) DO UPDATE SET member_count = EXCLUDED.member_count, updated_at = NOW()`,
        [column(plan.counts, 0), column(plan.counts, 1)]);
    }
    await client.query(
      `INSERT INTO indexer_state (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [STATE_KEY, String(through)]);
    await client.query('COMMIT');
    return { added: plan.inserts.length, merged: plan.moves.length };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function readProgress(db) {
  const { rows } = await db.query('SELECT value FROM indexer_state WHERE key = $1', [STATE_KEY]);
  return rows[0] ? Number(rows[0].value) : null;
}

module.exports = { STATE_KEY, readCospends, planMerge, applyCospends, readProgress };
