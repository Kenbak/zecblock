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

# Blocks mined by one mining pool
curl 'https://api.zecblock.com/v1/blocks?pool=F2Pool&limit=5'
```

## Conventions

- Responses are JSON with `data` and `meta`. Standard cursor lists use `meta.page`. Other endpoints document their own pagination.
- Units vary by field. Exact zatoshi amounts are decimal strings (1 ZEC = 100,000,000 zatoshis). On `/v1/transactions/shielded`, `amountZec` is in ZEC. Unknown or encrypted amounts are not zero.
- Shielded amounts, recipients and memos are encrypted on chain and stay private. A Unified Address does not reveal shielded history.
- OpenAPI 3.1 description: https://zecblock.com/openapi-v1.json. Read-only MCP server for AI assistants: https://api.zecblock.com/v1/mcp (no authentication).
- Bulk data as Parquet, updated daily: https://huggingface.co/datasets/zecblock/zcash-mainnet (guide: https://zecblock.com/docs/dataset).

## Default rate limits

| Request | Default limit |
| --- | --- |
| General HTTP requests | 600 per minute per IP |
| Address lookups (/v1/addresses) | 120 per minute per IP |
| /v1/scan/orchard | 5 per minute per IP |
| /v1/scan/lightwalletd | 3 per minute per IP |
| New WebSocket connections | 10 per minute per IP |
| Open WebSocket connections | 50 per client |

Limits can change. HTTP RateLimit headers are authoritative for the quota they report. Additional endpoint limits can apply. On HTTP 429, wait for Retry-After.

## WebSocket

Connect to `wss://api.zecblock.com`. Use a native client. Browser pages on other sites are refused. This feed is separate from the versioned v1 contract. Messages are JSON with type and data. The server sends a ping every 30 seconds. Respond with a pong.

- `chain_tip` — On connection, when available, the tip includes height, hash and timestamp.
- `new_block` — A block can arrive with just height and hash. A full record also includes timestamp, transaction_count and size. Height and timestamp can be strings.
- `mempool_tx` — May contain only txid. Details can include size, fee (null when the node does not report it), time (Unix seconds), inputCount, outputCount, totalOutput, hasSapling, hasOrchard, hasIronwood and hasBonsai.
- `mempool_removed` — Includes txid and reason (mined or invalidated).

## Light client server (gRPC)

Wallets and apps can sync over gRPC with the `CompactTxStreamer` service (the lightwalletd protocol), over TLS. Free, no API key. Separate from the REST API; it does not expose the node RPC.

- Mainnet: `rpc.zecblock.com:443`
- Testnet: `testnet.rpc.zecblock.com:443`

## Endpoints

### Blocks

- `GET /v1/blocks`: Cursor-paginated block list (canonical listing endpoint). Filter by mining pool (pool=F2Pool), node software, UTC date, height, size, fees, transaction count or parent interval. Each block includes miner_pool. total_fees is the sum of fees for the block, in zatoshis.
- `GET /v1/blocks/:heightOrHash`: Block detail by height or hash.
- `GET /v1/blocks/:hashOrHeight/archive`: Orphaned/non-canonical block archive lookup.

### Transactions

- `GET /v1/transactions`: Cursor-paginated transaction list with type filter. fee, total_input and total_output use zatoshis.
- `GET /v1/transactions/:txid`: Full transaction detail (inputs, outputs with spent_txid, cross-chain bridge match). Use fields ending in Zat or Zats for exact decimal-string zatoshis. ZEC numbers are for display. On the canonical chain, outputs[].spent_txid identifies the indexed spending transaction. It is null for unspent outputs or when unavailable. Outputs with script_type nulldata cannot be spent.
- `GET /v1/transactions/:txid/linkability`: Linkability analysis for one transaction.
- `GET /v1/transactions/:txid/raw`: Raw transaction hex.
- `GET /v1/transactions/:txid/verbose`: Verbose decoded transaction (zebra getrawtransaction verbose=1).
- `GET /v1/transactions/shielded`: Shielding, deshielding and fully shielded transaction collection. amountZec is in ZEC for shielding and deshielding. It is null for fully shielded transactions.
- `GET /v1/transactions/shielded-summary`: Shielded transaction summary metrics.
- `POST /v1/transactions/broadcast`: Broadcast a fully-signed raw transaction (no keys involved). Browsers can submit signed transactions without credentials.
  - HTTP 409 (already-in-mempool, already-mined) means already sent. Do not resend.
  - HTTP 400 means refused. Correct the request or transaction before retrying. Possible codes are malformed, expired, wrong-consensus-branch-id, inputs-spent, inputs-not-found, fee-too-low and rejected.
  - HTTP 502 or 504 (broadcast-unconfirmed) leaves the outcome unknown. Look up the txid in /v1/mempool/:txid and /v1/transactions/:txid before resending or building a replacement.
- `POST /v1/transactions/raw/batch`: Batch raw-tx fetch by txid list (read-only despite POST verb; body carries the id list).

### Addresses

- `GET /v1/labels`: Known-address label directory.
- `GET /v1/addresses/:address`: Address summary and snapshot-paginated transaction history. Send page and limit; follow pagination.nextCursor, prevCursor or lastCursor with the corresponding page. Cursors expire after one hour, a service restart or a reorg (409: reload without cursor). Numeric pages are supported within 100,000 rows of either end; use cursors for deeper traversal. Overview balances are current; pagination.total and snapshotHeight describe the frozen history. balance, totalReceived and totalSent are exact zatoshi strings. Null means unavailable. An address from another network returns HTTP 400 with code ADDRESS_WRONG_NETWORK.
- `GET /v1/labels/:address`: Label for one address.
- `GET /v1/addresses/:address/activity`: Totals of a transparent, TEX or post-quantum Bonsai address over a range of UTC days or its whole history: transaction count, received, sent and net zatoshis, and the largest net receipt and largest net spend. Amounts are exact zatoshi strings and netZat is signed. Change returned to the address counts as both received and sent. Largest movements rank by net effect on this address and count ties. Check range.complete before treating totals as final. Very busy addresses can return 503 over long ranges. Request a shorter range.
- `GET /v1/addresses/:address/graph`: Address cluster/linkage graph.
- `GET /v1/addresses/:address/utxos`: Confirmed unspent transparent outputs (UTXOs) of a transparent or TEX address, in (txid, vout) order, for building transactions. Exact zatoshi values, block height, confirmations, coinbase flag and scriptPubKey. Confirmed transparent and TEX outputs only. Pending spends can still appear. totalValueZat covers the whole set in exact zatoshis. Pages follow txid then vout. Compare snapshotHeight and snapshotHash between pages and restart on change for a consistent set. A balance mismatch returns 503.
- `GET /v1/addresses/rich-list`: Top addresses by transparent balance. Use fields ending in Zat for exact decimal-string zatoshis. ZEC numbers are for display.

### Mempool

- `GET /v1/mempool`: Current mempool transaction summaries.
- `GET /v1/mempool/:txid`: Single mempool transaction detail. Whether our node holds the transaction in its mempool now, with its details.
  - When inMempool is false, expiry gives the expiry height our node saved on arrival. expired is true once the indexed chain is past that height without a record of the transaction. expiry is null when our node never received it, it has no expiry height, or the index holds a record of it. Null does not mean the transaction is valid or still pending.
- `GET /v1/hub/queue/:txid`: Whether a zero-indexer hub holds this transaction for its next batch flush.
- `GET /v1/mempool/waits`: Historical confirmation waits: how long mined transactions waited between first reaching our observer nodes and our nodes receiving their block, by fee per action, transaction kind, logical actions and mempool depth. Waits measure first observed mempool receipt to first canonical block receipt in seconds. Only covered blocks count. A recorded day needs 80% block coverage. ready requires seven such completed days. Percentiles are null below 20 measurements, or 100 for p99. totals.byFeePerActionZip2009 groups estimated zatoshis per logical action into under400PerAction, from400To999PerAction, atLeast1000PerAction and unknown. Zakura v1.11 uses 400. The mainnet wallet standard fell from 5,000 to 1,000 at block 3,590,000 before recording began. The legacy totals.byFeePerAction groups the same measurements into under400PerAction, from400To4999PerAction, atLeast5000PerAction and unknown. Use one breakdown at a time.

### Network

- `GET /v1/network/accounting`: Latest canonical block fees, miner receipts and separate authoritative NSM reserve balance. The reserve is a signed zatoshi string separate from circulating supply. Check the node and indexed heights separately. feesToNsmZat is the minimum removal and minerFeeAllocationZat is the maximum before underclaims. Receipts exclude compulsory payouts. Unknown values and reissuance are null.
- `GET /v1/network/accounting/history`: Canonical block fee allocations, shielded activity and sampled NSM/supply history. Zat fields are exact zatoshi strings. Each block removes at least floor(3 × fees / 5). Missing blocks or receipts leave affected sums null. The NSM balance is the last canonical observation within the bucket, identified by nsmSampleHeight, hash and header time. Gaps or absent samples leave it null. Reserve growth differs from total removals. Reissuance is unavailable.
- `GET /v1/network/attestations`: Curated Zero Indexer endpoints with periodic enclave, TLS binding and release observations. Per-observation freshness and release status remain separate.
- `GET /v1/network/attestations/:id`: One registered Zero Indexer endpoint and its latest observation. Unknown registry IDs return 404.
- `GET /v1/network/block-activity`: Average transactions and fees per block for each completed UTC day. The latest 90 completed UTC header days include coinbase. totalFeesZat is an exact zatoshi string. Daily means include every block and are null for incomplete measures. Mainnet target spacing changed from 75 to 25 seconds at NU7.
- `GET /v1/network/block-speed`: Daily block-interval history and seven-day summaries from canonical block headers, split at node-announced NU7 activation. Intervals use consecutive canonical block headers and the target spacing at each height. Boundary days may have complete=false. The seven-day summary is null with insufficient coverage and covers only the active era after activation.
- `GET /v1/network/block-time`: Observed block intervals and rolling averages with node-announced target spacing.
- `GET /v1/network/blockchain-info`: Chain state from our node: tip, consensus branch ID, network upgrades and pool balances. Wallets signing for the next block need the hexadecimal branch ID in consensus.nextblock. consensus.chaintip identifies the current branch. upgrades lists activation heights.
- `GET /v1/network/blocks/recent-summary`: Lightweight recent-blocks summary. coinbaseTransparentOutput is transparent coinbase outputs in ZEC, including non-miner payouts; minerReward is a deprecated alias and is not actual miner receipts. Missing amounts are null.
- `GET /v1/network/chain-size-history`: Chain size growth over time.
- `GET /v1/network/circulating-supply`: Circulating supply, plain-number legacy format.
- `GET /v1/network/emission`: Observed chain supply, scheduled daily subsidy at target spacing and a target-spacing supply projection. dailyEmission is signed net supply change. Missing or nonconsecutive days give null. circulatingZat and emissionZat use zatoshis. Check supplyObservedAt for freshness. dailyEmissionEstimate uses subsidy and target spacing, excluding fees. Projections exclude future removals and reissuance and are null without a baseline or schedule.
- `GET /v1/network/fee-distribution`: Daily observed fee percentiles. Percentiles use positive fees in zatoshis and exclude coinbase. If all-time history is unavailable, the response has requestedPeriod=all, period=30d and historyStatus=unavailable.
- `GET /v1/network/fees`: Fee estimates. ZIP-317 wallet estimates in ZEC for 2, 3 and 5 logical actions at the indexed tip. At mainnet block 3,590,000 ZIP 2009 lowered zip317.marginalFee from 5,000 to 1,000 zatoshis per action. With two grace actions, p2pkhStandardFee fell from 10,000 to 2,000 zatoshis. The resulting low, standard and high estimates are 0.00002, 0.00003 and 0.00005 ZEC. Zakura v1.11 node policy uses 400 zatoshis per action. An unavailable mainnet tip returns 503.
- `GET /v1/network/halving`: Node-observed halving schedule with dates at consensus target spacing. estimatedDate and eraProgress use scheduled target spacing. Future upgrades can change the forecast. Rewards may be unknown even with a known boundary. allocationsZat uses zatoshis. The deferredLockbox and fdldfLockbox split is null when unavailable.
- `GET /v1/network/health`: Zebra node health snapshot.
- `GET /v1/network/info`: Current indexed chain height.
- `GET /v1/network/nodes`: Ziggurat crawler node census.
- `GET /v1/network/nodes/concentration`: Node/ASN/geography concentration metrics.
- `GET /v1/network/nodes/health-score`: Per-node health scoring.
- `GET /v1/network/nodes/history`: Historical node count series. Each sample has its own torClassificationAvailable flag. torNodes is null for samples without a fresh matching classification, including older observations.
- `GET /v1/network/nodes/list`: Paged node list.
- `GET /v1/network/nodes/reliability`: Node reliability metrics.
- `GET /v1/network/nodes/stats`: Node census summary stats. stats.medianPingMs and stats.avgPingMs are the median and mean in milliseconds across active crawler-qualified nodes with positive timings. stats.pingMeasuredNodes counts those nodes. Both timings are null when the count is zero. torNodes counts known Tor exits and hidden services. It is null without a matching classification checked within 600 seconds. Check torClassificationAvailable before using the count.
- `GET /v1/network/nodes/upgrade-readiness`: NU upgrade readiness by node. readinessPct is the share of active nodes advertising latestProtocol or newer. A self-reported version does not prove that the node knows the activation height.
- `GET /v1/network/peers`: Known peer list.
- `GET /v1/network/price`: Current ZEC price in USD, with its source and update time. (Mainnet data only)
- `GET /v1/network/price/at`: Historical ZEC price at a timestamp. (Mainnet data only)
- `GET /v1/network/protocol-stats`: Protocol version adoption stats.
- `GET /v1/network/stats`: Aggregate network statistics. Headline hashrate uses canonical target work over the full trailing 24 hours; mining.hashrateEstimate supplies shared 24h/7d windows and as-of timestamps. Unavailable rates are null.
- `GET /v1/network/supply`: Total/circulating supply.
- `GET /v1/network/supply/transparent-breakdown`: Transparent supply breakdown.
- `GET /v1/network/topology`: Observed address-advertisement graph. In mainnet crawl mode, directed links require fresh same-session Zcash checkpoint proof from the advertiser; advertised targets are not independently verified active nodes. Synthetic IDs omit endpoints. Missing or stale provenance returns topologyAvailable=false; supported empty snapshots return true with no links. observedAt records the collector snapshot and expiresAt bounds its display; truncated marks bounded partial output. Degree counts incident advertisements, while centrality and connectivity scores remain unavailable.
- `GET /v1/network/wallet-servers`: Registered public wallet servers with ZecBlock's own gRPC observations: reachability, reported tip, agreement with the canonical index, software and one response time. Mainnet only. One ZecBlock server measures each endpoint. Check checkedAt against staleAfterSeconds. tipDelta is the difference in blocks from reference.height, or null without a reference. responseMs measures one request on an open connection.

### Shielded pools

- `GET /v1/quantum/daily`: Per UTC day: Bonsai (post-quantum) transactions as a share of all non-coinbase transactions, the exposed transparent balance, and legacy transparent ZEC moved into Bonsai with the part from already-exposed keys.
- `GET /v1/quantum/exposure`: Quantum-exposed transparent balance split by holder type (exchange, mining pool, other labelled service, unlabelled) and by time since the coins last moved.
- `GET /v1/quantum/moves`: Latest transactions moving value into post-quantum (Bonsai) coins, with source and the part from already-exposed public keys.
- `GET /v1/quantum/stats`: Post-quantum (Bonsai) migration from legacy transparent addresses and Bonsai share of recent block space. spendCohorts compares transparent spends with one input and one or two outputs since NU8, within the last 30 completed UTC days plus today. Unknown fees are excluded. Percentiles are null below 20 samples. feeZat uses integer zatoshi strings.
- `GET /v1/shielded-pools/activity`: Daily canonical non-coinbase transaction counts by shielded pool. A transaction can count in several pools. Percentages use all confirmed non-coinbase transactions. Missing blocks or incomplete indexing leave day counts and period totals null. A measured zero stays zero.
- `GET /v1/shielded-pools/flows`: Daily public shielding and deshielding flows. Windows include today so far. The current UTC day or hour is incomplete.
- `GET /v1/shielded-pools/history`: Daily shielded and transparent pool balances from chain state.
- `GET /v1/shielded-pools/overview`: Shielded pool balances and observed changes. current.lockbox and current.fdldf are separate node balances in zatoshis outside the transparent pool. Each is null when unknown.
- `GET /v1/shielded-pools/sources`: Where value entering one shielded pool came from (pool migration, shielded coinbase, mining-reward sweeps, funding streams, exchanges, other transparent) and where value leaving it went (migration, fee, exchanges, other transparent), per UTC day, week or month. Exact zatoshis. inZat minus outZat gives the exact net change in zatoshis. Attribution follows one transaction, so direct mining rewards are a lower bound. Partial buckets stop at coverage boundaries. Uncovered amounts and affected totals are null. Use completeTotals for daily averages. Check staleReason if stale. Unavailable data returns 503.
- `GET /v1/shielded-pools/turnstile`: Public deshielding cohorts and subsequent observed destinations.

### Privacy

- `GET /v1/privacy/anonymity-set`: Counts of public shielding and deshielding flows at overlapping amount thresholds.
- `GET /v1/privacy/batch-risks`: Unusual bursts of equal withdrawals. (Mainnet only)
- `GET /v1/privacy/blend-check`: Transaction "blend" (mixing quality) check.
- `GET /v1/privacy/blend-check/split`: Blend-check split breakdown.
- `GET /v1/privacy/clusters`: The same withdrawal bursts, without totals. (Mainnet only)
- `GET /v1/privacy/common-amounts`: Observed public-flow amount buckets; not a measured anonymity set.
- `GET /v1/privacy/fee-lanes`: Fee-lane privacy heuristics. On mainnet the ZIP-317 standard is 5,000 zatoshis per action before block 3,590,000 and 1,000 from that block (ZIP 2009). Both summary and history use mined height. Priority is 4× standard. Standard includes near multiples from the estimated action floor up to priority, excluding priority itself. Both allow 2 zatoshis of rounding.
- `GET /v1/privacy/graph/:txid`: Privacy linkage graph rooted at a transaction. (Mainnet only)
- `GET /v1/privacy/linkage-edges`: Precomputed address linkage edges. (Mainnet only)
- `GET /v1/privacy/patterns`: The same withdrawal bursts in an older format. (Mainnet only)
- `GET /v1/privacy/recommended-swap-amounts`: Common round swap amounts observed in public flows; no privacy guarantee. (Mainnet only)
- `GET /v1/privacy/risks`: Per-transaction privacy risk indicators. (Mainnet only)
- `GET /v1/privacy/shield/:txid/batch`: Batch-shield linkage for a transaction. (Mainnet only)
- `GET /v1/privacy/shielding-distribution`: Distribution of shielding behavior.
- `GET /v1/privacy/stats`: Aggregate shielded-vs-transparent stats.
- `GET /v1/privacy/wallet-fingerprints`: Wallet fingerprinting signal aggregates. Fee patterns use the ZIP-317 standard at inclusion. Mainnet changed from 5,000 to 1,000 zatoshis per action at block 3,590,000 (ZIP 2009). The two-action Nozy pattern uses 4× that rate. Matches do not establish wallet identity or policy adoption.

### Mining

- `GET /v1/mining/difficulty-stability`: Mainnet difficulty swings before and since NU7. Each block is compared with the median difficulty of the surrounding 24 hours in its own era. (Mainnet data only) Mainnet data only. Each block needs 12 hours on either side in the same era. Compare up to 14 days on each side of activation, excluding the first six hours after it. Check reason when available is false.
- `GET /v1/mining/hashrate-history`: Work-based hashrate in Sol/s over full trailing 24h or 7d windows, sampled at midnight UTC. Current estimates and as-of times are shared through network/stats. Missing samples return null.
- `GET /v1/mining/hashrate-share`: Hashrate share over time. Shares use each pool’s fraction of canonical blocks by UTC header day. Today is partial. Unrecognized periods fall back to seven days.
- `GET /v1/mining/metrics`: Mining metrics summary. Solrate uses summed difficulty × 8192 divided by elapsed header seconds. Incomplete windows or nonpositive elapsed time give null. Block time averages signed intervals. Fees are in ZEC on mainnet and TAZ on testnet. Counts include coinbase.
- `GET /v1/mining/miner-behavior`: Attributed miner payout reward-date cohorts with exact earned, moved and unspent zatoshis. Completed UTC reward days reflect spending at refresh time. sellRatio measures outputs moved and cannot establish sales. Unattributed payouts are excluded. Check coverage and its 48-hour freshness threshold. Unavailable snapshots give summary=null.
- `GET /v1/mining/observation-lag`: Gap between miner header timestamps and first local-node observation, by pool, for 24h, 7d and 30d. Lag in seconds is first local receipt minus the miner’s header timestamp and can be negative. It includes clock differences. Median and p90 are null below minSample observations.
- `GET /v1/mining/orphan-rates`: Observed orphan rates and pool breakdowns for 24h, 7d and 30d, plus before/since NU7 windows once activated. Rates divide observed losses by canonical blocks plus observed losses. Coverage depends on observers. Incomplete canonical history or no canonical blocks gives null. raceRate counts only reorg losses and competitors received within two seconds of the winner or by an observer that missed it. Other losses are late.
- `GET /v1/mining/orphan-rates/daily`: Daily observed orphan rate for the last 7 to 90 UTC days, with dated coverage and NU7 events for charting. Daily rates use UTC header time and the same observed losses as /v1/mining/orphan-rates. Today is partial. A missing denominator gives null. Check events for changes in observer coverage before comparing days.
- `GET /v1/mining/polls/nu7-1`: NU7.1 miner sentiment poll tally from coinbase Miner Data ballots. One vote per canonical block at heights 3591200–3629650. Percentages use all 38,451 blocks. Only coinbase script ballots are read. memoUncheckedBlocks identifies possible uncounted memo ballots. Reorgs can change counts until final.
- `GET /v1/mining/polls/sapling-pause`: Tally of the miner poll on pausing Sapling withdrawals, from coinbase Miner Data ballots. One vote per canonical block at heights 3722500–3753600. Option 1 schedules the pause for January 12, 2027, option 2 sets no fixed date and option 3 sets no policy. Percentages use all 31,101 blocks. Only coinbase script ballots are read. memoUncheckedBlocks identifies possible uncounted memo ballots. Reorgs can change counts until final.
- `GET /v1/mining/pool-distribution`: Blocks per mining pool, with operator totals (brands of one company combined) and the operator Nakamoto coefficient.
- `GET /v1/mining/pool-ranking`: Ranked mining pools.
- `GET /v1/mining/rewards`: Block reward accounting.
- `GET /v1/mining/software`: Self-reported mining software markers: block-weighted shares, daily or weekly history, and indexed coverage. Coinbase markers are self-reported. Unknown and missing observations count toward the denominator.
- `GET /v1/mining/zodl-leaderboard`: ZODL miner leaderboard.

### Cross-chain

- `GET /v1/crosschain/addresses/:address`: Cross-chain swap history for one ZEC address. (Mainnet only)
- `GET /v1/crosschain/analytics`: Indexed ZEC swap analytics with explicit coverage, native ZEC volumes, UTC buckets and observed lifecycle counts. (Mainnet only)
- `GET /v1/crosschain/db-stats`: Materialized-view-backed swap dashboard stats. (Mainnet only)
- `GET /v1/crosschain/history`: Historical swap list. (Mainnet only)
- `GET /v1/crosschain/inflows`: Cross-chain inflow volume. (Mainnet only)
- `GET /v1/crosschain/outflows`: Cross-chain outflow volume. (Mainnet only)
- `GET /v1/crosschain/popular-pairs`: Most popular source/dest chain pairs. (Mainnet only)
- `GET /v1/crosschain/shielding`: Shielded rate of bridged ZEC: share delivered by successful NEAR 1Click inflows that reaches a shielded pool on arrival or on its first spend, with exact zatoshi breakdown and explicit coverage of swaps lacking a usable Zcash leg. (Mainnet only)
- `GET /v1/crosschain/size-distribution`: Swap size histogram. (Mainnet only)
- `GET /v1/crosschain/stats`: Cross-chain swap stats for the last 24 hours. volumeChange7d is null because the seven-day change is not calculated. (Mainnet only)
- `GET /v1/crosschain/status`: NEAR Intents integration configuration status. (Mainnet only)
- `GET /v1/crosschain/swaps`: Filterable swap records with exact amount strings, both transaction legs and filter-bound pagination. (Mainnet only)
- `GET /v1/crosschain/trends`: Cross-chain swap trends over time. (Mainnet only)
- `GET /v1/crosschain/venues`: Recent native-ZEC Maya or THORChain swaps with exact full transaction legs, provider observation time and cursor pagination. (Mainnet only) Recent observations can be up to five minutes old when stale. Unavailable data returns 503. Read amountBaseUnits with decimals. A successful streamed swap can include a partial refund. Check refundKind and all payout legs.
- `GET /v1/crosschain/venues/analytics`: Indexed Maya or THORChain native-ZEC analytics: history, volume, routes, outcomes and explicit traversal coverage. (Mainnet only) Venue histories can be incomplete or overlap. Do not sum them as unique volume. Amounts are exact decimal strings. USD uses the provider’s first stream interval price. Missing valuations are counted separately. Unavailable data returns 503.
- `GET /v1/crosschain/venues/swaps`: Filter and paginate indexed Maya or THORChain actions, retaining exact native legs, refund details and source identity. (Mainnet only) Keep the venue and filters unchanged with data.nextCursor. Read atomic amounts with their decimals. providerRecord includes affiliate and refund legs.
- `GET /v1/crosschain/volume-by-chain`: Swap volume grouped by source chain. (Mainnet only)
- `GET /v1/crosschain/wrapped-zec/supply`: Wrapped ZEC supply across chains (read-only RPC, no shared DB).

### Valuation

- `GET /v1/valuation/dormancy`: Coin dormancy metrics. (Mainnet only)
- `GET /v1/valuation/history`: Historical valuation series. (Mainnet only)
- `GET /v1/valuation/hodl-waves`: HODL wave age-band breakdown. (Mainnet only)
- `GET /v1/valuation/search-interest`: Imported Google Trends weekly observations, with provenance and provisional-week flags. Not a live feed or a valuation signal. (Mainnet only)
- `GET /v1/valuation/snapshot`: Current valuation snapshot. (Mainnet only)

### Analytics

- `GET /v1/analytics/usage-clock`: Time-of-day/week usage heatmap.
- `GET /v1/exchange-flows/balances`: ZEC held at labelled exchange and custody wallets at the end of each UTC day, for the entity set or one entity, with each entity balance at the end of the range. Exact zatoshis. balanceZat is a zatoshi string for labelled transparent wallets only. Changing labels can revise past balances. Partial days stop at coverage.throughTime. Uncovered balances are null. Check staleReason if stale. Unavailable data returns 503.
- `GET /v1/exchange-flows/counterparties`: Deposits into and withdrawals out of labelled exchange and custody wallets over a UTC-day range, split by the pool type of the other side of each transaction (transparent, shielded or mixed), summed and per entity, in exact zatoshis. The opposite side can be transparent, shielded or mixed. Transfers between labelled entities are excluded. Amounts are zatoshi strings. Partial days include events so far. Uncovered days make totals and byEntity null. Check staleReason if stale. Unavailable data returns 503.
- `GET /v1/exchange-flows/daily`: Daily deposits, withdrawals and net flow of labelled exchange and custody wallets, per entity or across all named entities. UTC days, exact zatoshis. Labelled transparent wallets only. Own-wallet moves, change and transfers between labelled entities are excluded. netZat is deposits minus withdrawals in exact zatoshi strings. Partial days run through coverage.throughTime. Uncovered days and affected totals are null. Check staleReason if stale. Unavailable data returns 503.
- `GET /v1/exchange-flows/events`: Individual classified deposits into and withdrawals out of labelled exchange and custody wallets, newest or largest first, with transaction, block and exact zatoshi amount. One event per transaction, entity and direction. amountZat is an unsigned zatoshi string. Check status and coverage.range before interpreting an empty page. Only complete coverage establishes zero events. Unavailable data returns 503.
- `GET /v1/exchange-flows/traces`: One step beyond each classified exchange event over a UTC-day range: whether withdrawn ZEC was shielded, moved on or held within 7 days, and whether deposits came from a shielded pool, block rewards or other transparent addresses. Exact zatoshis, summed and per entity. Trace withdrawals one step for seven days and deposits back to their inputs. Unfinished traces are pending. Amounts are zatoshi strings. Uncovered days make totals and byEntity null. Unavailable data returns 503.

### Statistics

- `GET /v1/stats/shielded-count`: Count of transactions using Sapling, Orchard or Ironwood, including mining rewards paid to shielded addresses.
- `GET /v1/stats/shielded-daily`: Transaction counts by UTC day for Sapling, Orchard or Ironwood, including mining rewards paid to shielded addresses. Each transaction counts once.

### Pool migration

- `GET /v1/migration/activity`: Compact hourly/daily migration activity buckets for time-series charts. volumeZat is the exact sum in zatoshis for each bucket.
- `GET /v1/migration/cohorts`: Migration cohort breakdown.
- `GET /v1/migration/denominations`: Migration by amount denomination.
- `GET /v1/migration/overview`: Sapling→Orchard/Ironwood migration overview.
- `GET /v1/migration/scatter`: Individual migration transactions with privacy classification (measured ~10.4MB response at current chain height). The fee signal for three- and four-action migration families uses the mainnet ZIP-317 rate at inclusion, 5,000 zatoshis per action before block 3,590,000 and 1,000 thereafter.
- `GET /v1/migration/scatter/compact`: Versioned compact migration points with bounded ranges, finalized chunks, ETags, and incremental canonical-tail cursors. The fee signal for three- and four-action migration families uses the mainnet ZIP-317 rate at inclusion, 5,000 zatoshis per action before block 3,590,000 and 1,000 thereafter.
- `GET /v1/migration/summary`: Small, fixed-size digest of migration activity (headline totals + 24h/7d windows). Amounts are exact integer zatoshis.
- `GET /v1/migration/tiers`: Migration progress by holding tier.

### Transparent exposure

- `GET /v1/transparent/exposed`: Transparent addresses with exposed-linkage risk.
- `GET /v1/transparent/exposed/summary`: Summary of transparent exposure risk.

### Network pulse

- `GET /v1/pulse`: Real-time "pulse" activity feed. (Mainnet only)
- `GET /v1/pulse/summary`: Pulse summary metrics. (Mainnet only)

### Names

- `GET /v1/names`: Cursor-paginated registered names.
- `GET /v1/names/:name`: Name registration or pricing when unregistered.
- `GET /v1/names/:name/events`: Recent public name registry events.
- `GET /v1/names/status`: Name registry status and pricing.

### Search

- `GET /v1/search/anchors/:root`: Look up blocks containing a given Sapling, Orchard or Ironwood anchor root. Returns up to 10 blocks per chain, newest first.
- `GET /v1/search/prefix`: Resolve a shortened transaction id or block hash to complete identifiers. Returns up to five indexed transactions and five canonical blocks in identifier order. Check truncated for more matches. The search excludes mempool transactions and orphan blocks.

### Wallet scanning

- `POST /v1/scan/lightwalletd`: Batch-scan blocks via Lightwalletd gRPC for client-side trial decryption. Supply both startHeight and endHeight. The default maximum range is 10,000 blocks per request.
- `POST /v1/scan/orchard`: Batch-scan a height range for Orchard transactions (wallet scanning aid). The default maximum range is 50,000 blocks per request.

### Forks & reorgs

- `GET /v1/uncles`: Recent orphaned blocks ("uncles").
- `GET /v1/uncles/:hash`: Single orphaned block detail.
- `GET /v1/uncles/forks`: Detected chain forks.
- `GET /v1/uncles/nodes`: Reporting node list for the reorg dashboard.
- `GET /v1/uncles/observed`: Competing blocks the observer network saw lose the race without a reorg on the main node. Node-validated competitors exclude current canonical blocks and the reorg archive in /v1/uncles. Results are newest height first. firstSeenAt is earliest capture. Coverage depends on observer availability.
- `GET /v1/uncles/stats`: Reorg/orphan dashboard stats. All-time totalOrphanedBlocks includes reorgs later reversed. observerOnlyOrphanedBlocks counts additional captured competitors and is null along with observerCaptureStartedAt when capture data is unavailable.

### Zift (Ask API)

- `GET /v1/ask`: Check whether guided answers, AI and research are available. (Mainnet only)
- `POST /v1/ask`: Select a pool, swap, transaction activity or Pulse analysis from a question and its context. (Mainnet only · Browser verification required for AI and research)
- `POST /v1/ask/chat`: Ask about a page or public data. Send turnScope back for follow-ups. When streaming, progress messages precede the final result or problem. (Mainnet only · Browser verification required for AI and research)
- `POST /v1/ask/explain`: Explain an analysis using public observations that match its evidence fingerprint. (Mainnet only · Browser verification required for AI and research)
- `POST /v1/ask/research/plan`: Draft a read-only query over public datasets. Set execute=true to run the validated query when research is available. (Mainnet only · Browser verification required for AI and research)
- `POST /v1/ask/research/query`: Run a validated read-only query over public datasets when research is available. Results are limited to 200 rows and 256 KiB. (Mainnet only · Browser verification required for AI and research)

### Crosslink

- `GET /v1/crosslink`: Crosslink overview stats. (Crosslink network)
- `GET /v1/crosslink/bft-chain`: BFT finalized chain segment. (Crosslink network)
- `GET /v1/crosslink/bft-tip`: Current BFT-finalized tip. (Crosslink network)
- `GET /v1/crosslink/block-hash/:height`: Block hash at a given height (used by external fork-finder scripts). (Crosslink network)
- `GET /v1/crosslink/bootstrap-info`: Crosslink bootstrap parameters. (Crosslink network)
- `GET /v1/crosslink/divergence-history`: PoW/BFT chain divergence history. (Crosslink network)
- `GET /v1/crosslink/finalizers`: Crosslink BFT finalizer set. (Crosslink network)
- `GET /v1/crosslink/finalizers/:pubkey`: Single finalizer detail. (Crosslink network)
- `GET /v1/crosslink/finalizers/:pubkey/participation`: Finalizer participation history. (Crosslink network)
- `GET /v1/crosslink/fork-monitor`: Fork monitor dashboard (reported node tips vs. cTAZ). (Crosslink network)
- `GET /v1/crosslink/participation`: Aggregate finalizer participation. (Crosslink network)
- `POST /v1/crosslink/fork-monitor/checks`: Live hash comparison at up to 10 heights (read-only RPC, no writes). (Crosslink network)
- `POST /v1/crosslink/fork-monitor/nodes`: Voluntary node self-registration for the fork monitor (per-name rate limited, capacity-bounded upstream). (Crosslink network)
- `DELETE /v1/crosslink/fork-monitor/nodes/:name`: Delete a node report using its registration ownership token. (Crosslink network)
