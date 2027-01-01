'use strict';

/**
 * Committed chain data for /v1/stream.
 *
 * Authority: `blocks` and `address_transactions` on the primary. The indexer
 * writes a block, its outputs and its address rows in one transaction, and a
 * rollback removes them in one transaction, so a repeatable-read snapshot
 * never shows a block without its address movements.
 */

const BLOCK_COLUMNS = 'b.height, b.hash, b.previous_block_hash, b.timestamp, b.transaction_count';
const MOVEMENT_COLUMNS = `a.address, a.txid, a.block_height, a.tx_index,
  COALESCE(a.value_in, 0)::text AS sent, COALESCE(a.value_out, 0)::text AS received`;

const toBlock = row => ({
  height: Number(row.height),
  hash: row.hash,
  previousHash: row.previous_block_hash || null,
  time: Number(row.timestamp),
  transactionCount: row.transaction_count == null ? null : Number(row.transaction_count),
  movements: new Map(), // address -> rows, in block order
});

/** Blocks that follow `parent` without a gap; anything after a gap is left for the next read. */
function linked(parent, rows) {
  const out = [];
  let previous = parent;
  for (const block of rows.map(toBlock)) {
    if (previous && (block.height !== previous.height + 1
      || (block.previousHash && block.previousHash !== previous.hash))) break;
    out.push(block);
    previous = block;
  }
  return out;
}

function addMovements(blocks, rows) {
  const byHeight = new Map(blocks.map(block => [block.height, block]));
  for (const row of rows) {
    const block = byHeight.get(Number(row.block_height));
    if (!block) continue;
    const list = block.movements.get(row.address);
    const item = { txid: row.txid, index: Number(row.tx_index), received: row.received, sent: row.sent };
    if (list) list.push(item); else block.movements.set(row.address, [item]);
  }
}

function createChainReader(pool) {
  async function snapshot(work) {
    const client = await pool.connect();
    let failed;
    let lost;
    // The pool listens only while a connection is idle. Without this, losing
    // the database in the middle of a read would end the process.
    const onLost = error => { lost = error; };
    client.on('error', onLost);
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      failed = error;
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      // A connection whose query timed out client-side is not reusable.
      client.release(lost || (failed && !failed.code ? failed : undefined));
      client.off('error', onLost);
    }
  }

  // Every address in these blocks, so the query never names a watched one.
  async function loadAll(client, blocks) {
    if (!blocks.length) return;
    const { rows } = await client.query(`SELECT ${MOVEMENT_COLUMNS}
      FROM transactions t
      JOIN address_transactions a ON a.txid = t.txid AND a.block_height = t.block_height
      WHERE t.block_height BETWEEN $1 AND $2
      ORDER BY a.block_height, a.tx_index`, [blocks[0].height, blocks.at(-1).height]);
    addMovements(blocks, rows);
  }

  const after = async (client, parent, limit) => linked(parent, (await client.query(
    `SELECT ${BLOCK_COLUMNS} FROM blocks b WHERE b.height > $1 ORDER BY b.height LIMIT $2`,
    [parent.height, limit],
  )).rows);

  return {
    /** The newest `size` blocks, oldest first, and whether the stored chain starts there. */
    latest: size => snapshot(async client => {
      const { rows } = await client.query(
        `SELECT ${BLOCK_COLUMNS} FROM blocks b ORDER BY b.height DESC LIMIT $1`, [size]);
      // Keep the unbroken run that ends at the tip.
      const blocks = [];
      for (const block of rows.map(toBlock)) {
        const next = blocks[0];
        if (next && (block.height !== next.height - 1
          || (next.previousHash && next.previousHash !== block.hash))) break;
        blocks.unshift(block);
      }
      await loadAll(client, blocks);
      return { blocks, whole: rows.length < size && blocks.length === rows.length };
    }),

    /**
     * What changed since `window` (oldest first): how many of its newest
     * blocks left the chain, and the blocks that follow what is left.
     * `removed` is null when none of the window is on the chain any more.
     */
    changes: (window, limit) => snapshot(async client => {
      const tip = window.at(-1);
      let kept = window.length;
      const { rows: [same] } = await client.query('SELECT hash FROM blocks WHERE height = $1', [tip.height]);
      if (same?.hash !== tip.hash) {
        const { rows } = await client.query('SELECT height, hash FROM blocks WHERE height BETWEEN $1 AND $2',
          [window[0].height, tip.height]);
        const canonical = new Map(rows.map(row => [Number(row.height), row.hash]));
        while (kept && canonical.get(window[kept - 1].height) !== window[kept - 1].hash) kept -= 1;
        if (!kept) return { removed: null, added: [] };
      }
      const added = await after(client, window[kept - 1], limit);
      await loadAll(client, added);
      return { removed: window.length - kept, added };
    }),

    /**
     * Where a cursor stands: on the chain, on blocks a reorg removed (with the
     * last common block and the removed ones, newest first), or unknown.
     */
    locate: cursor => snapshot(async client => {
      const removed = [];
      let { height, hash } = cursor;
      for (let step = 0; step <= 200; step += 1) {
        const { rows: [block] } = await client.query('SELECT hash FROM blocks WHERE height = $1', [height]);
        if (block?.hash === hash) return { block: { height, hash }, removed };
        const { rows: [orphan] } = await client.query(
          `SELECT previous_block_hash FROM orphaned_blocks
           WHERE hash = $1 AND height = $2 AND source IS DISTINCT FROM 'external'`, [hash, height]);
        if (!orphan?.previous_block_hash) return null;
        removed.push({ height, hash });
        height -= 1;
        hash = orphan.previous_block_hash;
      }
      return null;
    }),

    /**
     * Up to `limit` blocks after `parent`, not above `maxHeight`, with the
     * movements of `addresses`. `earlier` holds the `depth - 1` blocks before
     * them, for confirmation notices. Null when `parent` left the chain.
     */
    replay: ({ parent, maxHeight, limit, addresses, depth }) => snapshot(async client => {
      const from = Math.max(0, parent.height - depth + 2);
      const { rows } = await client.query(
        `SELECT ${BLOCK_COLUMNS} FROM blocks b WHERE b.height BETWEEN $1 AND $2 ORDER BY b.height`,
        [Math.min(from, parent.height), Math.min(maxHeight, parent.height + limit)]);
      const all = rows.map(toBlock);
      if (all.find(block => block.height === parent.height)?.hash !== parent.hash) return null;
      const blocks = linked(parent, rows.filter(row => Number(row.height) > parent.height));
      const earlier = all.filter(block => block.height <= parent.height);
      if (addresses.length && blocks.length) {
        const { rows: moves } = await client.query(`SELECT ${MOVEMENT_COLUMNS} FROM address_transactions a
          WHERE a.address = ANY($1::text[]) AND a.block_height BETWEEN $2 AND $3
          ORDER BY a.block_height, a.tx_index`, [addresses, earlier[0].height, blocks.at(-1).height]);
        addMovements([...earlier, ...blocks], moves);
      }
      return { earlier, blocks };
    }),

    /** Address and value of the given outputs, keyed `txid:n`. */
    async outputs(points) {
      const { rows } = await pool.query(`SELECT o.txid, o.vout_index, o.address, o.value::text AS value
        FROM unnest($1::text[], $2::int[]) AS p(txid, n)
        JOIN transaction_outputs o ON o.txid = p.txid AND o.vout_index = p.n`,
      [points.map(p => p.txid), points.map(p => p.n)]);
      return new Map(rows.map(row => [`${row.txid}:${row.vout_index}`, { address: row.address, value: row.value }]));
    },

    async isMined(txid) {
      return (await pool.query('SELECT 1 FROM transactions WHERE txid = $1', [txid])).rows.length > 0;
    },
  };
}

module.exports = { createChainReader };
