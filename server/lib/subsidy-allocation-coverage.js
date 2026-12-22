'use strict';

const fs = require('node:fs/promises');
const { sampledAllocationsSql } = require('../api/lib/subsidy-allocations');
const { writePrivateJson } = require('./subsidy-allocation-state');

const HASH = /^[0-9a-f]{64}$/;
const CHUNK_BLOCKS = 50_000;
const FULL_SCAN_MS = 60 * 60_000;
const sampled = sampledAllocationsSql('a');
const CANDIDATES_SQL = `SELECT b.height, b.hash FROM public.blocks b
  LEFT JOIN public.node_accounting_observations a
    ON a.height=b.height AND a.hash=b.hash AND a.chain=$3
  WHERE b.height BETWEEN $1 AND $2
    AND (${sampled.founders} IS NULL OR ${sampled.funding} IS NULL)
    AND NOT EXISTS (SELECT 1 FROM public.block_subsidy_allocations c
      WHERE c.hash=b.hash AND c.height=b.height AND c.chain=$3)
    AND NOT (b.hash = ANY($5::text[]))
  ORDER BY b.height LIMIT $4`;

// Remembers how far coverage was verified. Losing it only costs a full scan,
// so read and write problems never fail the caller.
function coverageStore(filePath) {
  return {
    async load() {
      try { return JSON.parse(await fs.readFile(filePath, 'utf8')); } catch { return null; }
    },
    async save(value) { await writePrivateJson(filePath, value).catch(() => {}); },
  };
}

// A block hash commits to every block before it. While the verified block is
// still canonical, everything below it is the chain that was already checked.
async function stillVerified(db, saved, { from, chain, now }) {
  if (saved?.version !== 1 || saved.chain !== chain || saved.from !== from
    || !Number.isSafeInteger(saved.height) || saved.height < from || !HASH.test(saved.hash ?? '')
    || !Number.isFinite(saved.fullScanAt) || saved.fullScanAt > now || now - saved.fullScanAt >= FULL_SCAN_MS) return false;
  const { rows } = await db.query('SELECT hash FROM public.blocks WHERE height=$1', [saved.height]);
  return rows[0]?.hash === saved.hash;
}

/**
 * Oldest blocks in [from, to] without known allocations, at most `limit`.
 *
 * With a store, only blocks above the last verified one are read. The whole
 * range is still read once an hour, which catches rows removed without a
 * reorg. Reads go in chunks so no statement grows with the chain.
 */
async function findUncovered(db, { from, to, chain, limit, excludeHashes = [], store = null, now = Date.now() }) {
  let start = from;
  let fullScanAt = now;
  if (store) {
    const saved = await store.load();
    if (await stillVerified(db, saved, { from, chain, now })) {
      start = saved.height + 1;
      fullScanAt = saved.fullScanAt;
    }
  }
  if (start > to) return [];
  // Read before the scan: if a reorg lands in between, this hash is no longer
  // canonical and the next run starts over.
  const top = store && (await db.query(`SELECT height, hash FROM public.blocks
    WHERE height BETWEEN $1 AND $2 ORDER BY height DESC LIMIT 1`, [start, to])).rows[0];
  const found = [];
  for (let low = start; low <= to && found.length < limit; low += CHUNK_BLOCKS) {
    const { rows } = await db.query(CANDIDATES_SQL,
      [low, Math.min(to, low + CHUNK_BLOCKS - 1), chain, limit - found.length, excludeHashes]);
    found.push(...rows);
  }
  // Excluded hashes are known gaps, so nothing past them counts as verified.
  if (top && !found.length && !excludeHashes.length) {
    await store.save({ version: 1, chain, from, height: Number(top.height), hash: top.hash, fullScanAt });
  }
  return found;
}

module.exports = { CHUNK_BLOCKS, FULL_SCAN_MS, CANDIDATES_SQL, coverageStore, findUncovered };
