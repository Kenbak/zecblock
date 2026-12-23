---
title: "Zcash blocks by mining pool: how to find them and who mined the most"
summary: "List every Zcash block a mining pool found at zecblock.com/blocks?pool=F2Pool or with the keyless API at api.zecblock.com/v1/blocks?pool=F2Pool. Over 30 UTC days to December 21, 2026, Foundry USA was the top single pool label, but ViaBTC's two payout labels together made it the largest operator, with 29.28% of 103,656 blocks."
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
  - label: "Block 3,701,792 (Foundry USA, payout address)"
    url: "https://zecblock.com/block/3701792"
  - label: "Block 3,701,771 (Sluicey Pool, coinbase tag)"
    url: "https://zecblock.com/block/3701771"
  - label: "Block 3,701,486 (no known pool)"
    url: "https://zecblock.com/block/3701486"
---

Which blocks did a given pool mine? On ZecBlock the answer is one URL away, on the site or through the free API. This article shows both, then uses them to measure who found Zcash's blocks over the 30 UTC days from **November 22 to December 21, 2026**: blocks 3,598,146 to 3,701,801, **103,656 blocks** in total.

## Find a pool's blocks on the site

Open the [blocks list](https://zecblock.com/blocks) and pick a pool in the filters, or put the pool's name in the URL:

- [zecblock.com/blocks?pool=F2Pool](https://zecblock.com/blocks?pool=F2Pool)
- [zecblock.com/blocks?pool=Foundry%20USA](https://zecblock.com/blocks?pool=Foundry%20USA) (encode spaces as `%20`)
- [zecblock.com/blocks?pool=unattributed](https://zecblock.com/blocks?pool=unattributed) for blocks with no known pool

The name must match ZecBlock's pool label exactly, as listed in the table below. The filter combines with UTC dates (`from`, `to`, inclusive), heights, size, fees, transaction count and node software, so [F2Pool's blocks over the 30 days](https://zecblock.com/blocks?pool=F2Pool&from=2026-11-22&to=2026-12-21) is a single link.

Each large pool also has its own page with its block share, orphan rate and quality score, for example [Foundry USA](https://zecblock.com/mining/pool/foundry) or [ViaBTC](https://zecblock.com/mining/pool/viabtc). The [mining page](https://zecblock.com/mining) ranks them all.

## Query the API

The same filter works on the REST API. No key or account is needed.

```bash
curl 'https://api.zecblock.com/v1/blocks?pool=F2Pool&from=2026-11-22&to=2026-12-21&limit=2'
```

Each block in `data` carries `miner_pool` (the pool label), `miner_address` (the transparent payout address, `null` when the reward went to a shielded address), `coinbase_hex` (the raw coinbase input, where pools write their tag), `software` and `intervalSeconds` (seconds since the parent block). `meta.page.total` is the number of matching blocks, so `limit=1` is enough to count them, and `meta.page.nextCursor` pages through the rest.

For pool shares rather than block lists, `GET /v1/mining/pool-distribution?period=30d` returns blocks per pool and per operator and the Nakamoto coefficient. Its 30 days are a rolling window ending now, so its figures will not match the completed UTC days used here.

## Who mined the most

Blocks found from November 22 to December 21, 2026 UTC, by pool label. Each count is `meta.page.total` from `/v1/blocks` for that label and window, retrieved December 23, 2026. The labels add up to all 103,656 blocks.

| Pool label | Blocks | Share |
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
| [Print Crypto](https://zecblock.com/blocks?pool=Print%20Crypto&from=2026-11-22&to=2026-12-21) | 425 | 0.41% |
| [NiceHash](https://zecblock.com/blocks?pool=NiceHash&from=2026-11-22&to=2026-12-21) | 385 | 0.37% |
| [Mining Dutch](https://zecblock.com/blocks?pool=Mining%20Dutch&from=2026-11-22&to=2026-12-21) | 33 | 0.03% |
| [Molepool](https://zecblock.com/blocks?pool=Molepool&from=2026-11-22&to=2026-12-21) | 6 | 0.01% |
| [SupaPool](https://zecblock.com/blocks?pool=SupaPool&from=2026-11-22&to=2026-12-21) | 5 | <0.01% |
| [PointSixPool](https://zecblock.com/blocks?pool=PointSixPool&from=2026-11-22&to=2026-12-21) | 2 | <0.01% |
| [No known pool](https://zecblock.com/blocks?pool=unattributed&from=2026-11-22&to=2026-12-21) | 867 | 0.84% |
| **Total** | **103,656** | **100%** |

Foundry USA is the largest single label. ViaBTC, however, pays out under two labels, its pool and its solo service. Together they found **30,350 blocks (29.28%)**, more than Foundry USA, which makes ViaBTC the largest operator over the period. ViaBTC and Foundry USA together found **56,535 blocks (54.54%)**, more than half. Adding F2Pool brings the top three operators to 68.16%.

These are shares of blocks found, which follow hashrate only on average. A pool's share over 30 days also moves with luck and with miners switching pools.

## How a block gets its pool

ZecBlock labels a block in two ways, in this order:

1. **Payout address.** If the coinbase pays a transparent address known to belong to a pool, that pool is the label. This is the stronger evidence. [Block 3,701,792](https://zecblock.com/block/3701792) pays Foundry USA's address; [block 3,701,794](https://zecblock.com/block/3701794) pays ViaBTC's solo address.
2. **Coinbase tag.** Otherwise, if the coinbase input carries a known pool marker, the tag names the pool. Pools that pay rewards to shielded addresses, or solo services that pay each finder directly, can only be recognised this way. [Block 3,701,771](https://zecblock.com/block/3701771) has a shielded payout and the tag "Get Sluicey Yall sluicey.xyz", so it is labelled Sluicey Pool. A tag is free text any miner can write, so a tag-only label is the block's own claim.

A block that matches neither is listed as having no known pool. [Block 3,701,486](https://zecblock.com/block/3701486) pays a transparent address with no public owner and carries no pool tag. "No known pool" is not one miner, and it is not zero: those 867 blocks may come from several solo miners or from pools ZecBlock does not yet recognise. On a block's page, a pool named only by its tag is marked "(coinbase tag)".

Labels are applied when you query. When ZecBlock learns a new payout address or tag, older blocks are relabelled.

## Reproduce it with SQL

The daily totals are also in the `mining_daily` dataset, which you can query from [Zift](https://zecblock.com/zift) or through ZecBlock's read-only MCP server (`sql_catalogue`, then `sql_query`):

```sql
SELECT pool, sum(blocks) AS blocks
FROM mining_daily
WHERE date >= '2026-11-22' AND date <= '2026-12-21'
GROUP BY pool
ORDER BY blocks DESC
```

`mining_daily` names blocks with no known pool `Unknown` (the API filter is `pool=unattributed`). It stores each day's labels when the day is summarised, while `/v1/blocks` labels at query time, so the two can differ by a few blocks after a relabelling. On December 23 they differed by 5 of the 103,656 blocks in this window: SupaPool and PointSixPool held 1 block each in `mining_daily` against 5 and 2 in the API, and `Unknown` held 872 against 867.
