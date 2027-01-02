"use strict";
// Reads behind /api/crosschain/{stats,inflows,outflows}. Rows come from the
// synced NEAR Intents records; `payload` is the provider's own record, so the
// inflow/outflow lists keep the shape they had when the API proxied NEAR.
const { CHAIN_CONFIG } = require("../../api/near-intents");

// ZEC-to-ZEC swaps are neither an inflow nor an outflow of the chain.
const DIRECTION_SQL = {
  inflow: "dest_chain='zec' AND source_chain<>'zec'",
  outflow: "source_chain='zec' AND dest_chain<>'zec'",
};
const number = (value) => Number(value || 0);

async function getSwapPage(db, { direction, limit, page, offset }) {
  const where = `status='SUCCESS' AND ${DIRECTION_SQL[direction]}`;
  const [rows, count] = await Promise.all([
    db.query(
      `SELECT payload FROM crosschain_swaps_v2 WHERE ${where}
       ORDER BY swap_created_at DESC, deposit_address DESC, deposit_memo DESC LIMIT $1 OFFSET $2`,
      [limit, offset],
    ),
    db.query(`SELECT count(*)::int AS total FROM crosschain_swaps_v2 WHERE ${where}`),
  ]);
  const { total } = count.rows[0];
  return {
    transactions: rows.rows.map((row) => row.payload),
    total,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

function chainTotals(rows, direction) {
  return rows
    .filter((row) => row.direction === direction)
    .map((row) => {
      const config = CHAIN_CONFIG[row.chain] || { color: "#888", symbol: row.chain.toUpperCase(), name: row.chain };
      return {
        chain: row.chain,
        symbol: config.symbol,
        name: config.name,
        color: config.color,
        volumeUsd: number(row.usd),
        volumeZec: number(row.zec),
        count: row.swaps,
      };
    })
    .sort((a, b) => b.volumeUsd - a.volumeUsd);
}

async function getSwapStats(db, now = Date.now()) {
  const since = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const window = "status='SUCCESS' AND swap_created_at>=$1 AND (source_chain='zec')<>(dest_chain='zec')";
  const [chains, recent, sync] = await Promise.all([
    db.query(
      `SELECT CASE WHEN dest_chain='zec' THEN 'inflow' ELSE 'outflow' END AS direction,
        CASE WHEN dest_chain='zec' THEN source_chain ELSE dest_chain END AS chain,
        count(*)::int AS swaps,
        sum(CASE WHEN dest_chain='zec' THEN source_amount_usd ELSE dest_amount_usd END) AS usd,
        sum(CASE WHEN dest_chain='zec' THEN dest_amount ELSE source_amount END) AS zec
       FROM crosschain_swaps_v2 WHERE ${window} GROUP BY 1,2`,
      [since],
    ),
    db.query(
      `SELECT deposit_address,swap_created_at,source_chain,source_token,source_amount,source_amount_usd,
        dest_chain,dest_token,dest_amount,status
       FROM crosschain_swaps_v2 WHERE ${window} ORDER BY swap_created_at DESC LIMIT 15`,
      [since],
    ),
    db.query("SELECT max(last_seen_at) AS seen FROM crosschain_swaps_v2 WHERE swap_created_at>=$1", [since]),
  ]);
  const inflows = chainTotals(chains.rows, "inflow");
  const outflows = chainTotals(chains.rows, "outflow");
  const total = (list, key) => list.reduce((sum, item) => sum + item[key], 0);
  const totalInflow24h = total(inflows, "volumeUsd");
  const totalOutflow24h = total(outflows, "volumeUsd");
  return {
    totalVolume24h: totalInflow24h + totalOutflow24h,
    totalInflow24h,
    totalOutflow24h,
    volumeChange7d: null,
    totalSwaps24h: total(inflows, "count") + total(outflows, "count"),
    inflows,
    outflows,
    recentSwaps: recent.rows.map((row) => ({
      id: row.deposit_address,
      timestamp: new Date(row.swap_created_at).getTime(),
      fromChain: row.source_chain,
      toChain: row.dest_chain,
      fromAmount: number(row.source_amount),
      fromSymbol: row.source_token,
      toAmount: number(row.dest_amount),
      toSymbol: row.dest_token,
      amountUsd: number(row.source_amount_usd),
      direction: row.dest_chain === "zec" ? "in" : "out",
      status: row.status,
      shielded: null,
    })),
    // When the sync job last saw a record in this window, not the request time.
    lastUpdated: sync.rows[0]?.seen ? new Date(sync.rows[0].seen).toISOString() : null,
  };
}

module.exports = { getSwapPage, getSwapStats };
