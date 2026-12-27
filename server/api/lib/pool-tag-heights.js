const { POOL_BY_ADDRESS, getPoolTagSql } = require('../mining-pools');

// Few blocks need their coinbase tag to name a pool: a recognized payout
// address wins over the tag. Reading every tag to find them is the slow part
// of a pool listing, so remember their heights once the blocks are settled.
// Blocks above `settled` are still matched from the database on every query.
const REORG_MARGIN = 1000; // Far deeper than any reorg the node accepts.
const MAX_AGE_MS = 6 * 60 * 60 * 1000; // Picks up repaired historical rows.

const KNOWN_ADDRESSES = Object.entries(POOL_BY_ADDRESS)
  .filter(([, p]) => p.name && !p.isFundingStream).map(([a]) => a);
/** Blocks whose payout address names no pool. `known` is a bound parameter. */
const unnamedSql = known => `(b.miner_address IS NULL OR b.miner_address<>ALL(${known}::text[]))`;

const states = new WeakMap(); // One entry per database pool.

async function load(db) {
  const tip = await db.query('SELECT COALESCE(max(height),0)::text AS height FROM blocks');
  const settled = Number(tip.rows[0].height) - REORG_MARGIN;
  // One plain scan, so PostgreSQL can split it between workers.
  const { rows } = await db.query(
    `SELECT tag, array_agg(height::text) AS heights FROM (
      SELECT b.height, ${getPoolTagSql('b.coinbase_hex')} AS tag
      FROM blocks b WHERE ${unnamedSql('$1')} AND b.height<=$2
    ) named WHERE tag IS NOT NULL GROUP BY tag`,
    [KNOWN_ADDRESSES, settled],
  );
  return {
    settled,
    byTag: new Map(rows.map(r => [r.tag, r.heights.map(Number)])),
    counts: new Map(), // Settled totals per pool, filled by the listing query.
    loadedAt: Date.now(),
  };
}

/** Settled tag heights. Waits for the first load, then refreshes behind the scenes. */
async function poolTagHeights(db) {
  let state = states.get(db);
  if (!state) states.set(db, state = { current: null, loading: null });
  const stale = !state.current || Date.now() - state.current.loadedAt > MAX_AGE_MS;
  if (stale && !state.loading) {
    state.loading = load(db)
      .then(value => { state.current = value; return value; })
      .finally(() => { state.loading = null; });
    // A failed refresh keeps the previous heights; the next request retries.
    state.loading.catch(() => {});
  }
  return state.current || state.loading;
}

module.exports = { poolTagHeights, unnamedSql, KNOWN_ADDRESSES };
