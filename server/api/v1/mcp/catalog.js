'use strict';

const { z } = require('zod');

const cursor = z.string().min(1).max(4096).optional();
const limit = z.number().int().min(1).max(25).default(10);
const period = z.enum(['7d', '30d', '90d', '1y', 'all']).optional();
const hash = z.string().regex(/^[a-fA-F0-9]{64}$/);
const utcDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const transparentAddress = z.string().regex(/^(?:t[123mn][1-9A-HJ-NP-Za-km-z]{33}|tu1[02-9ac-hj-np-z]{20,253})$/);
// Literal, not imported: the web image builds /docs/mcp from this file alone
// (.dockerignore). test/v1/mcp.test.js pins it to server/lib/exchange-flows ENTITY_IDS.
const EXCHANGE_ENTITY_IDS = ['binance', 'kraken', 'coinbase', 'coinbase_prime', 'gemini', 'grayscale', 'kucoin', 'okx', 'bitget', 'gate', 'hyperunit'];
const exchangeEntity = z.enum(['all', ...EXCHANGE_ENTITY_IDS]).optional();
// Events also take exchanges: every named entity except Hyperunit bridge custody.
const exchangeEventEntity = z.enum(['all', 'exchanges', ...EXCHANGE_ENTITY_IDS]).optional();
/** @type {Array<[string, string, string, Record<string, import('zod').ZodType>, boolean?]>} */
const tools = [
  ['chain_info', '/v1/network/info', 'Current indexed chain height.', {}],
  ['blocks', '/v1/blocks', 'Canonical blocks, newest first. To list the blocks a mining pool found, pass pool with the exact pool name (for example F2Pool, Foundry USA, ViaBTC, ViaBTC-Solo or Luxor) or unattributed for blocks with no known pool, optionally with inclusive UTC from/to dates. Each block includes miner_pool; meta.page.total counts all matches. Continue with meta.page cursors.', { limit, cursor, pool: z.string().min(1).max(64).optional(), from: utcDate, to: utcDate }],
  ['block', '/v1/blocks/:heightOrHash', 'One block by height or full hash, including canonical/orphan context.', { heightOrHash: z.union([z.number().int().min(0).max(999999999), hash]) }],
  ['transactions', '/v1/transactions', 'Recent public transaction records. Encrypted fields remain unavailable.', { limit, cursor }],
  ['transaction', '/v1/transactions/:txid', 'One transaction by its complete hash. Public facts do not reveal encrypted recipients or amounts.', { txid: hash }],
  ['mempool', '/v1/mempool', 'Observed pending transactions. This is a transient node observation.', {}],
  ['mempool_waits', '/v1/mempool/waits', 'Historical confirmation waits measured by ZecBlock\'s own observer nodes: percentiles, next-block share and coverage, overall and by fee per action, kind, logical actions and mempool depth. The ready flag indicates seven recorded days. byFeePerActionZip2009 splits at 400 and 1,000 zatoshis. Legacy byFeePerAction splits the same sample at 400 and 5,000. Fees do not predict inclusion.', { days: z.number().int().min(7).max(90).optional() }, true],
  ['address', '/v1/addresses/:address', 'Public activity of a transparent address, including a post-quantum Bonsai (tu1) address. Does not accept private or viewing keys.', { address: transparentAddress, limit, cursor }],
  ['address_activity', '/v1/addresses/:address/activity', 'Totals of a transparent or post-quantum Bonsai (tu1) address over inclusive UTC from/to dates, or its whole history without them: transaction count, received, sent and net zatoshis, and the largest net receipt and net spend with their transactions. Use it instead of paging through address history. Change returned to the address counts as both received and sent; net does not. range.complete=false means totals can still grow.', { address: transparentAddress, from: utcDate, to: utcDate }],
  ['network_supply', '/v1/network/supply', 'Supply accounting with the source response units and availability.', {}],
  ['network_accounting', '/v1/network/accounting', 'Observed protocol fee, reserve and supply accounting. Unknown is not zero.', {}],
  ['network_fees', '/v1/network/fees', 'ZIP-317 wallet estimates in ZEC for 2, 3 and 5 logical actions. On mainnet ZIP 2009 lowered the rate to 1,000 zatoshis per action at block 3,590,000.', {}],
  ['network_halving', '/v1/network/halving', 'Network subsidy and halving schedule. Estimates are not confirmed activation times.', {}],
  ['pool_overview', '/v1/shielded-pools/overview', 'Public aggregate shielded-pool balances, not individual shielded balances.', {}],
  ['pool_history', '/v1/shielded-pools/history', 'Historical aggregate pool balances with source coverage.', { period }],
  ['pool_activity', '/v1/shielded-pools/activity', 'Pool involvement counts and shares. A transaction may involve multiple pools. Use period, or from/to for complete UTC days ending yesterday at the latest (at most 366 days).', { period, from: utcDate, to: utcDate }],
  ['crosschain_analytics', '/v1/crosschain/analytics', 'Indexed NEAR 1Click analytics only; retain coverage and status exclusions.', { period }, true],
  ['crosschain_swaps', '/v1/crosschain/swaps', 'Indexed NEAR 1Click swaps; provider-observed outcomes are not a census of all venues.', { period, limit, cursor, direction: z.enum(['inflow', 'outflow']).optional() }, true],
  ['crosschain_shielding', '/v1/crosschain/shielding', 'Share of NEAR 1Click-delivered ZEC that is shielded on arrival or on its first spend. Rates cover only swaps with a usable Zcash leg; report coverage with the rate.', { period: z.enum(['30d', '90d', '1y', 'all']).optional() }, true],
  ['crosschain_venues', '/v1/crosschain/venues', 'Recent native-ZEC Maya or THORChain actions. A bounded provider feed, not complete indexed history or NEAR totals.', { venue: z.enum(['maya', 'thorchain']), limit, cursor: z.string().min(1).max(2048).optional() }, true],
  ['crosschain_venue_analytics', '/v1/crosschain/venues/analytics', 'Indexed Maya or THORChain history, flows, rankings and outcomes. Preserve traversal coverage and valuation basis.', { venue: z.enum(['maya', 'thorchain']), period }, true],
  ['crosschain_venue_swaps', '/v1/crosschain/venues/swaps', 'Indexed Maya or THORChain swap/refund actions with venue-bound pagination and exact full legs.', { venue: z.enum(['maya', 'thorchain']), period, limit, cursor, direction: z.enum(['inflow', 'outflow', 'internal']).optional() }, true],
  ['exchange_flows_daily', '/v1/exchange-flows/daily', 'Daily ZEC deposits into, withdrawals out of and net flow of labelled exchange and custody wallets (UTC days, exact zatoshis). Labelled transparent wallets only, so totals are a floor, not reserves. Keep per-day coverage: none is unknown, not zero.', { entity: exchangeEntity, from: utcDate, to: utcDate }, true],
  ['exchange_flow_events', '/v1/exchange-flows/events', 'Individual classified exchange deposits and withdrawals with full txid, block and exact zatoshi amount, newest (sort=time) or largest (sort=amount) first. Use it to find the transactions behind exchange_flows_daily. entity=exchanges leaves out Hyperunit bridge custody. coverage.range none or partial means unknown days, not zero.', { entity: exchangeEventEntity, direction: z.enum(['all', 'deposit', 'withdrawal']).optional(), from: utcDate, to: utcDate, minZat: z.string().regex(/^(0|[1-9][0-9]{0,18})$/).optional(), sort: z.enum(['time', 'amount']).optional(), limit, cursor: z.string().min(1).max(512).optional() }, true],
  ['exchange_flow_counterparties', '/v1/exchange-flows/counterparties', 'Exchange deposits and withdrawals over a UTC-day range, split by whether the other side of each transaction was transparent, shielded or mixed, summed and per entity, in exact zatoshis. Answers questions such as how much ZEC left exchanges straight to shielded addresses. entity=exchanges leaves out Hyperunit bridge custody. Totals are null when the range leaves coverage: unknown, not zero.', { entity: exchangeEventEntity, from: utcDate, to: utcDate }, true],
  ['exchange_flow_traces', '/v1/exchange-flows/traces', 'One step beyond exchange flows over a UTC-day range: how much withdrawn ZEC was shielded, moved on or still held within 7 days, and how much deposited ZEC came straight from a shielded pool, from block rewards or from other transparent addresses. Exact zatoshis, summed and per entity. Events not yet traced are pending, not zero; later hops are not followed. entity=exchanges leaves out Hyperunit bridge custody.', { entity: exchangeEventEntity, from: utcDate, to: utcDate }, true],
  ['exchange_balances', '/v1/exchange-flows/balances', 'ZEC held at labelled exchange and custody wallets at the end of each UTC day, for all entities, exchanges (without Hyperunit bridge custody) or one entity, plus each entity balance at the end of the range. Exact zatoshis. Covers labelled transparent wallets only, so it is a lower bound of what an exchange holds, and history changes when labels are added. Days after coverage are null, not zero.', { entity: exchangeEventEntity, from: utcDate, to: utcDate }, true],
  ['reorg_summary', '/v1/uncles/stats', 'Locally observed reorg and orphan statistics; retain observer/coverage limits.', {}],
];

function getTools(network) {
  return tools.filter(tool => !tool[4] || network === 'mainnet').map(([name, path, description, shape]) => ({
    name, path, description, schema: z.object(shape).strict(),
  }));
}

module.exports = { getTools, EXCHANGE_ENTITY_IDS };
