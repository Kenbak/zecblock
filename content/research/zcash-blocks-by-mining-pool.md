---
title: "Zcash mining pools: which pools found the most blocks, and how to look up any pool's blocks"
summary: "Blocks credited to two operators, ViaBTC and Foundry USA, made up more than half of Zcash's blocks between November 22 and December 21, 2026. Here is the full breakdown, how ZecBlock attributes each block, and how to list a pool's blocks on ZecBlock or through its free API."
published: "2026-12-23"
tags: ["mining", "mining pools", "blocks", "API"]
sources:
  - label: "ZecBlock blocks list filtered by pool"
    url: "https://zecblock.com/blocks?pool=F2Pool"
  - label: "ZecBlock REST API: GET /v1/blocks (pool filter)"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock mining pools and pool pages"
    url: "https://zecblock.com/mining"
  - label: "ZecBlock SQL dataset mining_daily (Zift)"
    url: "https://zecblock.com/zift"
  - label: "ViaBTC pool: public ZEC block list"
    url: "https://www.viabtc.com/res/pool/ZEC/block?cursor=3700000&limit=50"
  - label: "Block 3,701,792 (Foundry USA, payout address)"
    url: "https://zecblock.com/block/3701792"
  - label: "Block 3,701,771 (Sluicey Pool, coinbase tag)"
    url: "https://zecblock.com/block/3701771"
  - label: "Block 3,701,486 (no known pool)"
    url: "https://zecblock.com/block/3701486"
category: "mining"
---

Zcash added 103,656 blocks to its chain in the 30 days from November 22 to December 21, 2026. ZecBlock credits them to seventeen pool names, but most of the blocks went to very few of them. Foundry USA was credited with a quarter of all blocks on its own. ViaBTC was credited with even more, once you notice that its blocks pay out under two names.

## The short version

ViaBTC's blocks pay two different addresses, which ZecBlock lists as ViaBTC (18,154 blocks) and ViaBTC-Solo (12,196 blocks). ViaBTC's own public block list includes both. We checked six stretches of 50 blocks from that list across the period: all 300 blocks were at one of the two addresses, with matching block hashes, and no other blocks were at those addresses in those stretches. Put together that is 30,350 blocks, or 29.28%, which makes ViaBTC the largest operator on Zcash over the period. Foundry USA comes next with 26,185 blocks (25.26%).

Between them, those two operators were credited with 54.54% of the blocks. Add F2Pool and the top three reach 68.16%.

Two caveats before reading too much into it. First, this counts blocks, not hashrate: a pool's share of blocks estimates its share of the hashrate, but luck and miners moving between pools shift it from week to week. Second, a block does not record who mined it, so every pool name here is ZecBlock's attribution, explained further down.

## The full table

Every pool credited with at least one block between November 22 and December 21, 2026 (UTC), which covers blocks 3,598,146 to 3,701,801. Click a pool to see its blocks for that period.

| Pool | Blocks | Share |
|---|---|---|
| [Foundry USA](https://zecblock.com/blocks?pool=Foundry%20USA&from=2026-11-22&to=2026-12-21) | 26,185 | 25.26% |
| [ViaBTC](https://zecblock.com/blocks?pool=ViaBTC&from=2026-11-22&to=2026-12-21) | 18,154 | 17.51% |
| [F2Pool](https://zecblock.com/blocks?pool=F2Pool&from=2026-11-22&to=2026-12-21) | 14,113 | 13.62% |
| [Luxor](https://zecblock.com/blocks?pool=Luxor&from=2026-11-22&to=2026-12-21) | 12,942 | 12.49% |
| [ViaBTC-Solo](https://zecblock.com/blocks?pool=ViaBTC-Solo&from=2026-11-22&to=2026-12-21) | 12,196 | 11.77% |
| [AntPool](https://zecblock.com/blocks?pool=AntPool&from=2026-11-22&to=2026-12-21) | 5,486 | 5.29% |
| [2Miners](https://zecblock.com/blocks?pool=2Miners&from=2026-11-22&to=2026-12-21) | 4,358 | 4.20% |
| [Sluicey Pool](https://zecblock.com/blocks?pool=Sluicey%20Pool&from=2026-11-22&to=2026-12-21) | 4,295 | 4.14% |
| [ZEC Mining Pool](https://zecblock.com/blocks?pool=ZEC%20Mining%20Pool&from=2026-11-22&to=2026-12-21) | 2,151 | 2.08% |
| [KuPool](https://zecblock.com/blocks?pool=KuPool&from=2026-11-22&to=2026-12-21) | 1,186 | 1.14% |
| [Kryptex](https://zecblock.com/blocks?pool=Kryptex&from=2026-11-22&to=2026-12-21) | 867 | 0.84% |
| [NiceHash](https://zecblock.com/blocks?pool=NiceHash&from=2026-11-22&to=2026-12-21) | 513 | 0.49% |
| [Print Crypto](https://zecblock.com/blocks?pool=Print%20Crypto&from=2026-11-22&to=2026-12-21) | 425 | 0.41% |
| [Mining Dutch](https://zecblock.com/blocks?pool=Mining%20Dutch&from=2026-11-22&to=2026-12-21) | 33 | 0.03% |
| [Molepool](https://zecblock.com/blocks?pool=Molepool&from=2026-11-22&to=2026-12-21) | 6 | 0.01% |
| [SupaPool](https://zecblock.com/blocks?pool=SupaPool&from=2026-11-22&to=2026-12-21) | 5 | <0.01% |
| [PointSixPool](https://zecblock.com/blocks?pool=PointSixPool&from=2026-11-22&to=2026-12-21) | 2 | <0.01% |
| [No known pool](https://zecblock.com/blocks?pool=unattributed&from=2026-11-22&to=2026-12-21) | 739 | 0.71% |
| **Total** | **103,656** | **100%** |

The counts were taken from ZecBlock's API on December 23, 2026, and they add up to every block in the period. About 6% of all blocks (6,577) are named only by the note the miner wrote: every Sluicey Pool and ZEC Mining Pool block, 128 of NiceHash's and 3 of SupaPool's.

NiceHash is a hashrate marketplace rather than a pool, so its row is hashrate rented out by its customers. 385 of its blocks pay NiceHash's known address. The other 128 pay shielded addresses and are named only by their /NiceHash/ note.

## Looking up a pool's blocks yourself

On the site, open the [blocks list](https://zecblock.com/blocks), open the filters and pick a pool. The choice ends up in the address bar, so [zecblock.com/blocks?pool=F2Pool](https://zecblock.com/blocks?pool=F2Pool) is a link you can share. You can narrow it by date, height, size, fees or transaction count in the same panel.

Pool names have to match ZecBlock's pool names exactly, as in the table above. A name with a space, like Foundry USA, becomes `Foundry%20USA` (or `Foundry+USA`) in a link. Blocks with no known pool are under `pool=unattributed`.

The bigger pools also have their own pages with share, orphan rate and a quality score, such as [Foundry USA](https://zecblock.com/mining/pool/foundry) and [ViaBTC](https://zecblock.com/mining/pool/viabtc). The [mining page](https://zecblock.com/mining) ranks all of them.

If you'd rather script it, the same filter works on the API, with no key or sign-up:

```bash
curl 'https://api.zecblock.com/v1/blocks?pool=F2Pool&from=2026-11-22&to=2026-12-21&limit=2'
```

Each block comes back with its pool name in `miner_pool` (empty when no pool is known), the transparent payout address in `miner_address` (empty when the reward went to a shielded address) and the miner's note in raw form in `coinbase_hex`. The response also says how many blocks matched in total, which is how the table above was built: one request per pool.

There is also a ready-made share breakdown at `/v1/mining/pool-distribution?period=30d`. Its 30 days end roughly when you ask (responses are cached for a few minutes), so its numbers will not match this article's fixed dates.

## How ZecBlock knows which pool found a block

A Zcash block doesn't carry a field saying who mined it. ZecBlock works it out from two clues.

The first is where the block reward goes. Most large pools collect rewards at transparent addresses that ZecBlock has matched to them, so a block paying one of those is easy to place. [Block 3,701,792](https://zecblock.com/block/3701792), for example, pays Foundry USA.

The second is the note the miner writes into the block. Some pools pay rewards into shielded addresses, and some solo services pay each miner directly, so the address tells you nothing. Many of them sign their blocks instead. [Block 3,701,771](https://zecblock.com/block/3701771) has a shielded payout and the note "Get Sluicey Yall sluicey.xyz", so it goes to Sluicey Pool. Anyone can write anything in that note, so a block named this way is taking the miner's word for it. ZecBlock marks those blocks "(coinbase tag)" on the block page.

When neither clue fits, the block is listed under no known pool. [Block 3,701,486](https://zecblock.com/block/3701486) pays an address ZecBlock has not matched to any pool and carries no note. Of the 739 such blocks, 441 pay that same address and 151 have no transparent payout address (34 of those carry a /ZEC-UAE/ note that ZecBlock does not map to a pool). Another 29 carry a /solo/ note and pay other addresses. How many miners are behind them is unknown. When a new address or note is identified, the older blocks are relabelled on the site and in the API.

## Checking the numbers with SQL

The same breakdown can be queried day by day from the `mining_daily` dataset, in [Zift](https://zecblock.com/zift) or through ZecBlock's MCP server:

```sql
SELECT pool, sum(blocks) AS blocks
FROM mining_daily
WHERE date >= '2026-11-22' AND date <= '2026-12-21'
GROUP BY pool
ORDER BY blocks DESC
```

It calls blocks with no known pool `Unknown`. It records each day's labels when that day is summarised, so after ZecBlock identifies a new address or note, it can differ from the API until those days are rebuilt.
