# Zcash Block Explorer REST API — ZecBlock

> Free public Zcash API: blocks, transactions, transparent addresses, the mempool, shielded pool balances and network data. Mainnet base URL https://api.zecblock.com/v1. No API key and no account needed.

Web reference: https://zecblock.com/docs · Explorer: https://zecblock.com · Source: https://github.com/Kenbak/zecblock

This file is generated from the same source as https://zecblock.com/docs.md (`npm run docs:api`).

## Quickstart

Mainnet base URL: https://api.zecblock.com/v1. Testnet: https://api.testnet.zecblock.com/v1. Public reads need no API key and no account.

```bash
# Latest blocks
curl 'https://api.zecblock.com/v1/blocks?limit=5'

# One block by height or hash
curl 'https://api.zecblock.com/v1/blocks/3000000'

# One transaction
curl 'https://api.zecblock.com/v1/transactions/19872155009fcb5496c6db9120651943dcf0b43e6b7dde3e36ae2eee49812b79'

# A transparent address: balance and history
curl 'https://api.zecblock.com/v1/addresses/t1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg'

# Mempool
curl 'https://api.zecblock.com/v1/mempool'

# Shielded pool balances and transparent supply
curl 'https://api.zecblock.com/v1/shielded-pools/overview'
```

## Conventions

- Responses are JSON with `data` and `meta`. Lists page with the cursor in `meta.page`.
- Amounts are in zatoshis (1 ZEC = 100,000,000 zatoshis). Exact amount fields are decimal strings; unknown or encrypted amounts are not zero.
- Shielded amounts, recipients and memos are encrypted on chain and stay private. A Unified Address does not reveal shielded history.
- Responses carry `RateLimit-*` headers. On HTTP 429, wait for `Retry-After`.
- OpenAPI 3.1 description: https://zecblock.com/openapi-v1.json. Read-only MCP server for AI assistants: https://api.zecblock.com/v1/mcp (no authentication).

## Light client server (gRPC)

Wallets and apps can sync over gRPC with the `CompactTxStreamer` service (the lightwalletd protocol), over TLS. Free, no API key. Separate from the REST API; it does not expose the node RPC.

- Mainnet: `rpc.zecblock.com:443`
- Testnet: `testnet.rpc.zecblock.com:443`

## Endpoints

### Blocks

- `GET /v1/blocks`: Cursor-paginated block list (canonical listing endpoint).
- `GET /v1/blocks/:heightOrHash`: Block detail by height or hash.
- `GET /v1/blocks/:hashOrHeight/archive`: Orphaned/non-canonical block archive lookup.

### Transactions

- `GET /v1/transactions`: Cursor-paginated transaction list with type filter.
- `GET /v1/transactions/:txid`: Full transaction detail (inputs, outputs, cross-chain bridge match).
- `GET /v1/transactions/:txid/linkability`: Linkability analysis for one transaction.
- `GET /v1/transactions/:txid/raw`: Raw transaction hex.
- `GET /v1/transactions/:txid/verbose`: Verbose decoded transaction (zebra getrawtransaction verbose=1).
- `GET /v1/transactions/shielded`: Shielding, deshielding and fully shielded transaction collection.
- `GET /v1/transactions/shielded-summary`: Shielded transaction summary metrics.
- `POST /v1/transactions/broadcast`: Broadcast a fully-signed raw transaction (no keys involved).
- `POST /v1/transactions/raw/batch`: Batch raw-tx fetch by txid list (read-only despite POST verb; body carries the id list).

### Addresses

- `GET /v1/labels`: Known-address label directory.
- `GET /v1/addresses/:address`: Address summary and snapshot-paginated transaction history. Send page and limit; follow pagination.nextCursor, prevCursor or lastCursor with the corresponding page. Cursors expire after one hour, a service restart or a reorg (409: reload without cursor). Numeric pages are supported within 100,000 rows of either end; use cursors for deeper traversal. Overview balances are current; pagination.total and snapshotHeight describe the frozen history.
- `GET /v1/labels/:address`: Label for one address.
- `GET /v1/addresses/:address/graph`: Address cluster/linkage graph.
- `GET /v1/addresses/:address/utxos`: Confirmed unspent transparent outputs (UTXOs) of a transparent or TEX address, in (txid, vout) order, for building transactions. Exact zatoshi values, block height, confirmations, coinbase flag and scriptPubKey.
- `GET /v1/addresses/rich-list`: Top addresses by transparent balance.

### Mempool

- `GET /v1/mempool`: Current mempool transaction summaries.
- `GET /v1/mempool/:txid`: Single mempool transaction detail.
- `GET /v1/hub/queue/:txid`: Whether a zero-indexer hub holds this transaction for its next batch flush.
- `GET /v1/mempool/waits`: Historical confirmation waits: how long mined transactions waited between first reaching our observer nodes and our nodes receiving their block, by fee per action, transaction kind, logical actions and mempool depth.

### Network

- `GET /v1/network/accounting`: Latest canonical block fees, miner receipts and separate authoritative NSM reserve balance.
- `GET /v1/network/accounting/history`: Canonical block fee allocations, shielded activity and sampled NSM/supply history.
- `GET /v1/network/attestations`: Curated Zero Indexer endpoints with periodic enclave, TLS binding and release observations. Per-observation freshness and release status remain separate.
- `GET /v1/network/attestations/:id`: One registered Zero Indexer endpoint and its latest observation. Unknown registry IDs return 404.
- `GET /v1/network/block-activity`: Average transactions and fees per block for each completed UTC day.
- `GET /v1/network/block-speed`: Daily block-interval history and seven-day summaries from canonical block headers, split at node-announced NU7 activation.
- `GET /v1/network/block-time`: Observed block intervals and rolling averages with node-announced target spacing.
- `GET /v1/network/blockchain-info`: Chain state from our node: tip, consensus branch ID, network upgrades and pool balances.
- `GET /v1/network/blocks/recent-summary`: Lightweight recent-blocks summary. coinbaseTransparentOutput is transparent coinbase outputs in ZEC, including non-miner payouts; minerReward is a deprecated alias and is not actual miner receipts. Missing amounts are null.
- `GET /v1/network/chain-size-history`: Chain size growth over time.
- `GET /v1/network/circulating-supply`: Circulating supply, plain-number legacy format.
- `GET /v1/network/emission`: Observed chain supply, scheduled daily subsidy at target spacing and a target-spacing supply projection.
- `GET /v1/network/fee-distribution`: Daily observed fee percentiles.
- `GET /v1/network/fees`: Fee estimates.
- `GET /v1/network/halving`: Node-observed halving schedule with dates at consensus target spacing.
- `GET /v1/network/health`: Zebra node health snapshot.
- `GET /v1/network/info`: Current indexed chain height.
- `GET /v1/network/nodes`: Ziggurat crawler node census.
- `GET /v1/network/nodes/concentration`: Node/ASN/geography concentration metrics.
- `GET /v1/network/nodes/health-score`: Per-node health scoring.
- `GET /v1/network/nodes/history`: Historical node count series.
- `GET /v1/network/nodes/list`: Paged node list.
- `GET /v1/network/nodes/reliability`: Node reliability metrics.
- `GET /v1/network/nodes/stats`: Node census summary stats.
- `GET /v1/network/nodes/upgrade-readiness`: NU upgrade readiness by node.
- `GET /v1/network/peers`: Known peer list.
- `GET /v1/network/price`: Current ZEC price in USD, with its source and update time.
- `GET /v1/network/price/at`: Historical ZEC price at a timestamp.
- `GET /v1/network/protocol-stats`: Protocol version adoption stats.
- `GET /v1/network/stats`: Aggregate network statistics. Headline hashrate uses canonical target work over the full trailing 24 hours; mining.hashrateEstimate supplies shared 24h/7d windows and as-of timestamps. Unavailable rates are null.
- `GET /v1/network/supply`: Total/circulating supply.
- `GET /v1/network/supply/transparent-breakdown`: Transparent supply breakdown.
- `GET /v1/network/topology`: Observed address-advertisement graph. In mainnet crawl mode, directed links require fresh same-session Zcash checkpoint proof from the advertiser; advertised targets are not independently verified active nodes. Synthetic IDs omit endpoints. Missing or stale provenance returns topologyAvailable=false; supported empty snapshots return true with no links. observedAt records the collector snapshot and expiresAt bounds its display; truncated marks bounded partial output. Degree counts incident advertisements, while centrality and connectivity scores remain unavailable.
- `GET /v1/network/wallet-servers`: Registered public wallet servers with ZecBlock's own gRPC observations: reachability, reported tip, agreement with the canonical index, software and one response time. Mainnet only.

### Shielded pools

- `GET /v1/quantum/daily`: Per UTC day: Bonsai (post-quantum) transactions as a share of all non-coinbase transactions, the exposed transparent balance, and legacy transparent ZEC moved into Bonsai with the part from already-exposed keys.
- `GET /v1/quantum/exposure`: Quantum-exposed transparent balance split by holder type (exchange, mining pool, other labelled service, unlabelled) and by time since the coins last moved.
- `GET /v1/quantum/moves`: Latest transactions moving value into post-quantum (Bonsai) coins, with source and the part from already-exposed public keys.
- `GET /v1/quantum/stats`: Post-quantum (Bonsai) migration from legacy transparent addresses and Bonsai share of recent block space.
- `GET /v1/shielded-pools/activity`: Daily canonical non-coinbase transaction counts by shielded pool.
- `GET /v1/shielded-pools/flows`: Daily public shielding and deshielding flows.
- `GET /v1/shielded-pools/history`: Daily shielded and transparent pool balances from chain state.
- `GET /v1/shielded-pools/overview`: Shielded pool balances and observed changes.
- `GET /v1/shielded-pools/sources`: Where value entering one shielded pool came from (pool migration, shielded coinbase, mining-reward sweeps, funding streams, exchanges, other transparent) and where value leaving it went (migration, fee, exchanges, other transparent), per UTC day, week or month. Exact zatoshis.
- `GET /v1/shielded-pools/turnstile`: Public deshielding cohorts and subsequent observed destinations.

### Privacy

- `GET /v1/privacy/anonymity-set`: Counts of public shielding and deshielding flows at overlapping amount thresholds.
- `GET /v1/privacy/batch-risks`: Unusual bursts of equal withdrawals.
- `GET /v1/privacy/blend-check`: Transaction "blend" (mixing quality) check.
- `GET /v1/privacy/blend-check/split`: Blend-check split breakdown.
- `GET /v1/privacy/clusters`: The same withdrawal bursts, without totals.
- `GET /v1/privacy/common-amounts`: Observed public-flow amount buckets; not a measured anonymity set.
- `GET /v1/privacy/fee-lanes`: Fee-lane privacy heuristics.
- `GET /v1/privacy/graph/:txid`: Privacy linkage graph rooted at a transaction.
- `GET /v1/privacy/linkage-edges`: Precomputed address linkage edges.
- `GET /v1/privacy/patterns`: The same withdrawal bursts in an older format.
- `GET /v1/privacy/recommended-swap-amounts`: Common round swap amounts observed in public flows; no privacy guarantee.
- `GET /v1/privacy/risks`: Per-transaction privacy risk indicators.
- `GET /v1/privacy/shield/:txid/batch`: Batch-shield linkage for a transaction.
- `GET /v1/privacy/shielding-distribution`: Distribution of shielding behavior.
- `GET /v1/privacy/stats`: Aggregate shielded-vs-transparent stats.
- `GET /v1/privacy/wallet-fingerprints`: Wallet fingerprinting signal aggregates.

### Mining

- `GET /v1/mining/difficulty-stability`: Mainnet difficulty swings before and since NU7. Each block is compared with the median difficulty of the surrounding 24 hours in its own era.
- `GET /v1/mining/hashrate-history`: Work-based hashrate in Sol/s over full trailing 24h or 7d windows, sampled at midnight UTC. Current estimates and as-of times are shared through network/stats. Missing samples return null.
- `GET /v1/mining/hashrate-share`: Hashrate share over time.
- `GET /v1/mining/metrics`: Mining metrics summary.
- `GET /v1/mining/miner-behavior`: Attributed miner payout reward-date cohorts with exact earned, moved and unspent zatoshis.
- `GET /v1/mining/observation-lag`: Gap between miner header timestamps and first local-node observation, by pool, for 24h, 7d and 30d.
- `GET /v1/mining/orphan-rates`: Observed orphan rates and pool breakdowns for 24h, 7d and 30d, plus before/since NU7 windows once activated.
- `GET /v1/mining/orphan-rates/daily`: Daily observed orphan rate for the last 7 to 90 UTC days, with dated coverage and NU7 events for charting.
- `GET /v1/mining/polls/nu7-1`: NU7.1 miner sentiment poll tally from coinbase Miner Data ballots.
- `GET /v1/mining/pool-distribution`: Blocks per mining pool, with operator totals (brands of one company combined) and the operator Nakamoto coefficient.
- `GET /v1/mining/pool-ranking`: Ranked mining pools.
- `GET /v1/mining/rewards`: Block reward accounting.
- `GET /v1/mining/software`: Self-reported mining software markers: block-weighted shares, daily or weekly history, and indexed coverage.
- `GET /v1/mining/zodl-leaderboard`: ZODL miner leaderboard.

### Cross-chain

- `GET /v1/crosschain/addresses/:address`: Cross-chain swap history for one ZEC address.
- `GET /v1/crosschain/analytics`: Indexed ZEC swap analytics with explicit coverage, native ZEC volumes, UTC buckets and observed lifecycle counts.
- `GET /v1/crosschain/db-stats`: Materialized-view-backed swap dashboard stats.
- `GET /v1/crosschain/history`: Historical swap list.
- `GET /v1/crosschain/inflows`: Cross-chain inflow volume.
- `GET /v1/crosschain/outflows`: Cross-chain outflow volume.
- `GET /v1/crosschain/popular-pairs`: Most popular source/dest chain pairs.
- `GET /v1/crosschain/shielding`: Shielded rate of bridged ZEC: share delivered by successful NEAR 1Click inflows that reaches a shielded pool on arrival or on its first spend, with exact zatoshi breakdown and explicit coverage of swaps lacking a usable Zcash leg.
- `GET /v1/crosschain/size-distribution`: Swap size histogram.
- `GET /v1/crosschain/stats`: Cross-chain swap stats.
- `GET /v1/crosschain/status`: NEAR Intents integration configuration status.
- `GET /v1/crosschain/swaps`: Filterable swap records with exact amount strings, both transaction legs and filter-bound pagination.
- `GET /v1/crosschain/trends`: Cross-chain swap trends over time.
- `GET /v1/crosschain/venues`: Recent native-ZEC Maya or THORChain swaps with exact full transaction legs, provider observation time and cursor pagination.
- `GET /v1/crosschain/venues/analytics`: Indexed Maya or THORChain native-ZEC analytics: history, volume, routes, outcomes and explicit traversal coverage.
- `GET /v1/crosschain/venues/swaps`: Filter and paginate indexed Maya or THORChain actions, retaining exact native legs, refund details and source identity.
- `GET /v1/crosschain/volume-by-chain`: Swap volume grouped by source chain.
- `GET /v1/crosschain/wrapped-zec/supply`: Wrapped ZEC supply across chains (read-only RPC, no shared DB).

### Valuation

- `GET /v1/valuation/dormancy`: Coin dormancy metrics.
- `GET /v1/valuation/history`: Historical valuation series.
- `GET /v1/valuation/hodl-waves`: HODL wave age-band breakdown.
- `GET /v1/valuation/search-interest`: Imported Google Trends weekly observations, with provenance and provisional-week flags. Not a live feed or a valuation signal.
- `GET /v1/valuation/snapshot`: Current valuation snapshot.

### Analytics

- `GET /v1/analytics/usage-clock`: Time-of-day/week usage heatmap.
- `GET /v1/exchange-flows/balances`: ZEC held at labelled exchange and custody wallets at the end of each UTC day, for the entity set or one entity, with each entity balance at the end of the range. Exact zatoshis.
- `GET /v1/exchange-flows/counterparties`: Deposits into and withdrawals out of labelled exchange and custody wallets over a UTC-day range, split by the pool type of the other side of each transaction (transparent, shielded or mixed), summed and per entity, in exact zatoshis.
- `GET /v1/exchange-flows/daily`: Daily deposits, withdrawals and net flow of labelled exchange and custody wallets, per entity or across all named entities. UTC days, exact zatoshis.
- `GET /v1/exchange-flows/events`: Individual classified deposits into and withdrawals out of labelled exchange and custody wallets, newest or largest first, with transaction, block and exact zatoshi amount.
- `GET /v1/exchange-flows/traces`: One step beyond each classified exchange event over a UTC-day range: whether withdrawn ZEC was shielded, moved on or held within 7 days, and whether deposits came from a shielded pool, block rewards or other transparent addresses. Exact zatoshis, summed and per entity.

### Statistics

- `GET /v1/stats/shielded-count`: Running count of shielded transactions.
- `GET /v1/stats/shielded-daily`: Daily shielded transaction counts.

### Pool migration

- `GET /v1/migration/activity`: Compact hourly/daily migration activity buckets for time-series charts.
- `GET /v1/migration/cohorts`: Migration cohort breakdown.
- `GET /v1/migration/denominations`: Migration by amount denomination.
- `GET /v1/migration/overview`: Sapling→Orchard/Ironwood migration overview.
- `GET /v1/migration/scatter`: Individual migration transactions with privacy classification (measured ~10.4MB response at current chain height).
- `GET /v1/migration/scatter/compact`: Versioned compact migration points with bounded ranges, finalized chunks, ETags, and incremental canonical-tail cursors.
- `GET /v1/migration/summary`: Small, fixed-size digest of migration activity (headline totals + 24h/7d windows).
- `GET /v1/migration/tiers`: Migration progress by holding tier.

### Transparent exposure

- `GET /v1/transparent/exposed`: Transparent addresses with exposed-linkage risk.
- `GET /v1/transparent/exposed/summary`: Summary of transparent exposure risk.

### Network pulse

- `GET /v1/pulse`: Real-time "pulse" activity feed.
- `GET /v1/pulse/summary`: Pulse summary metrics.

### Names

- `GET /v1/names`: Cursor-paginated registered names.
- `GET /v1/names/:name`: Name registration or pricing when unregistered.
- `GET /v1/names/:name/events`: Recent public name registry events.
- `GET /v1/names/status`: Name registry status and pricing.

### Search

- `GET /v1/search/anchors/:root`: Look up the block containing a given Sapling, Orchard or Ironwood anchor root.
- `GET /v1/search/prefix`: Resolve a shortened transaction id or block hash to complete identifiers.

### Wallet scanning

- `POST /v1/scan/lightwalletd`: Batch-scan blocks via Lightwalletd gRPC for client-side trial decryption.
- `POST /v1/scan/orchard`: Batch-scan a height range for Orchard transactions (wallet scanning aid).

### Forks & reorgs

- `GET /v1/uncles`: Recent orphaned blocks ("uncles").
- `GET /v1/uncles/:hash`: Single orphaned block detail.
- `GET /v1/uncles/forks`: Detected chain forks.
- `GET /v1/uncles/nodes`: Reporting node list for the reorg dashboard.
- `GET /v1/uncles/observed`: Competing blocks the observer network saw lose the race without a reorg on the main node.
- `GET /v1/uncles/stats`: Reorg/orphan dashboard stats.

### Zift (Ask API)

- `GET /v1/ask`: Mainnet Ask capability: guided starter analyses or configured AI interpretation. Private, no-store.
- `POST /v1/ask`: Select a validated mainnet pool, swap, transaction-activity or Pulse analysis from a question and current context. Returns a specification, never invented observations. Free-form AI requires configured provider and shared usage limits.
- `POST /v1/ask/chat`: Contextual mainnet questions with reviewed public sources, supported languages and bounded history. Optional restricted replica analytics return dated count/pool rankings by day, week or month. Paid answers require bot verification and shared spend limits; analytics additionally require private-worker query quotas. Arbitrary SQL is never accepted. Replies carry a server-written turnScope that the client may send back, schema-checked, for follow-ups. With Accept: application/x-ndjson an agent reply may stream stage-only progress lines before one result or problem line holding the usual body.
- `POST /v1/ask/explain`: Explain a mainnet analysis using server-fetched public evidence. Requires configured AI and an exact fingerprint match with the chart observations. Private, no-store.
- `POST /v1/ask/research/plan`: Feature-gated mainnet research: draft reviewed read-only PostgreSQL over three public datasets. Requires AI, challenge and shared spend admission. Returns validated SQL; execute=true runs it through the same isolated read-only worker in one admitted request.
- `POST /v1/ask/research/query`: Feature-gated mainnet research: validated SELECT with joins, nonrecursive CTEs and windows over blocks, transactions and public flows. Challenge/IP and worker quotas apply; manual execution does not call AI. Exact decimal strings, 200 rows and 256 KiB maximum. No writes, private tables or arbitrary functions.

### Crosslink

- `GET /v1/crosslink`: Crosslink overview stats.
- `GET /v1/crosslink/bft-chain`: BFT finalized chain segment.
- `GET /v1/crosslink/bft-tip`: Current BFT-finalized tip.
- `GET /v1/crosslink/block-hash/:height`: Block hash at a given height (used by external fork-finder scripts).
- `GET /v1/crosslink/bootstrap-info`: Crosslink bootstrap parameters.
- `GET /v1/crosslink/divergence-history`: PoW/BFT chain divergence history.
- `GET /v1/crosslink/finalizers`: Crosslink BFT finalizer set.
- `GET /v1/crosslink/finalizers/:pubkey`: Single finalizer detail.
- `GET /v1/crosslink/finalizers/:pubkey/participation`: Finalizer participation history.
- `GET /v1/crosslink/fork-monitor`: Fork monitor dashboard (reported node tips vs. cTAZ).
- `GET /v1/crosslink/participation`: Aggregate finalizer participation.
- `POST /v1/crosslink/fork-monitor/checks`: Live hash comparison at up to 10 heights (read-only RPC, no writes).
- `POST /v1/crosslink/fork-monitor/nodes`: Voluntary node self-registration for the fork monitor (per-name rate limited, capacity-bounded upstream).
- `DELETE /v1/crosslink/fork-monitor/nodes/:name`: Delete a node report using its registration ownership token.
