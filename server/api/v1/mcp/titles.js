'use strict';

// Human-readable tool titles. Claude's connector directory flags tools
// without a title, and clients show these in tool lists and approvals.
const TOOL_TITLES = Object.freeze({
  chain_info: 'Chain tip',
  blocks: 'Recent blocks',
  block: 'Block details',
  transactions: 'Recent transactions',
  transaction: 'Transaction details',
  mempool: 'Mempool',
  mempool_waits: 'Confirmation waits',
  address: 'Address details',
  address_activity: 'Address activity totals',
  network_supply: 'ZEC supply',
  network_accounting: 'Supply accounting',
  network_fees: 'Network fees',
  network_halving: 'Next halving',
  pool_overview: 'Shielded pool overview',
  pool_history: 'Shielded pool history',
  pool_activity: 'Shielded pool activity',
  crosschain_analytics: 'Cross-chain swap analytics',
  crosschain_swaps: 'Cross-chain swaps',
  crosschain_shielding: 'Cross-chain shielding',
  crosschain_venues: 'Cross-chain venues',
  crosschain_venue_analytics: 'Cross-chain venue analytics',
  crosschain_venue_swaps: 'Cross-chain venue swaps',
  exchange_flows_daily: 'Daily exchange flows',
  exchange_flow_events: 'Exchange flow events',
  exchange_flow_counterparties: 'Exchange flow counterparties',
  exchange_flow_traces: 'Exchange flow traces',
  exchange_balances: 'Exchange balances',
  reorg_summary: 'Reorg summary',
  sql_catalogue: 'SQL dataset catalogue',
  sql_query: 'Run read-only SQL',
});

function toolTitle(name) {
  return TOOL_TITLES[name] || name.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

module.exports = { TOOL_TITLES, toolTitle };
