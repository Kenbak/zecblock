---
title: "Zakura vs Zebra: what the blocks show"
summary: "Zakura marked its first Zcash block on July 14, 2026. In the 30 days to December 23 its mark was on 77.83% of blocks. Zakura-marked blocks also reached ZecBlock sooner after their timestamp, with a median of 9.8 seconds against 13.5 for Zebra."
reviewed: "2026-12-24"
releaseAt: "2026-12-29"
category: "mining"
sources:
  - label: "ZecBlock REST API: GET /v1/blocks (pool and software filters) and /v1/mining/orphan-rates"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock SQL datasets software_daily and block_timing (Zift)"
    url: "https://zecblock.com/zift"
  - label: "ZecBlock mining concentration and software"
    url: "https://zecblock.com/mining/concentration"
  - label: "Block 3,412,420 (first block with a Zakura mark)"
    url: "https://zecblock.com/block/3412420"
tags: ["mining", "zakura", "zebra", "software"]
related: ["zcash-mining-software-coinbase-tags", "zcash-blocks-by-mining-pool", "zcash-mining-pool-concentration-vs-operators", "zcash-reorgs-orphans-and-observer-blocks"]
---

Zakura marked its first Zcash block on July 14, 2026. In the 30 days to December 23, its mark was on 80,689 of 103,670 blocks, or 77.83%. Most of that rise took about five weeks.

Its blocks also reached us sooner after the time written in them: a median of 9.8 seconds, against 13.5 for blocks marked by Zebra, the Zcash Foundation's node.

Both programs leave a small mark in the blocks they help build. It is self-reported and tells you what built that block, not what the rest of the network's nodes run.

## Five weeks, five pools

The first Zakura-marked block was [3,412,420](https://zecblock.com/block/3412420), found by Mining Dutch on July 14. From mid-September the larger pools followed, each in its own way:

- **ViaBTC** produced its first Zakura-marked block on September 15 and its last Zebra-marked one on September 21.
- **F2Pool** took two days, September 21 to 23.
- **Luxor** switched almost completely on September 16 and 17, went back to Zebra from September 19 to 23, then switched again on September 24.
- **AntPool** did it on October 20. Its last Zebra-marked block came 70 minutes after its first Zakura-marked one.
- **Foundry USA** started on October 13 and still produces both.

| Week starting | Zakura | Zebra | No mark |
|---|---:|---:|---:|
| September 7 | 0.37% | 88.26% | 11.36% |
| September 14 | 10.67% | 78.37% | 10.97% |
| September 21 | 51.70% | 39.26% | 9.04% |
| October 12 | 70.80% | 22.58% | 6.62% |
| October 26 | 82.97% | 10.96% | 6.07% |
| December 14 | 75.82% | 19.12% | 5.05% |

Zakura has stayed above 75% in every full week since October 19. The highest was 82.97%, at the end of October.

Zebra remains an important part of the network. It marked 17.05% of blocks in the last 30 days, most of them from ViaBTC-Solo (12,034 blocks) and Foundry USA (4,113). Zcash benefits from having both programs in use.

## Sooner after the timestamp

Every block carries a time written by its miner. We compared it with the moment ZecBlock first received the block, for all 103,670 blocks:

| Blocks | Zakura, median | Zebra, median |
|---|---:|---:|
| All pools | 9.8 s | 13.5 s |
| Foundry USA | 11.8 s | 16.1 s |
| ViaBTC (Zakura) and ViaBTC-Solo (Zebra) | 13.2 s | 13.4 s |

Foundry USA is the most useful row, because the same pool finds blocks under both marks. There, the median gap was 4.3 seconds shorter for Zakura-marked blocks. ViaBTC's two pools were nearly level.

The gap includes the miner's clock and how long before the find the time was set, as well as travel time, so it is not a pure speed test.

Orphan rates, the share of blocks that lose a race to a competitor, don't settle a comparison between the two programs. They differ too much from pool to pool, even among pools using the same one.

What the blocks do show clearly is adoption. In five months, Zakura went from a single marked block to more than three in every four.

## Method and coverage

- **Main window:** November 24 to December 23, 2026 (UTC), blocks 3,605,041 to 3,708,710, 103,670 in total. Weeks start on Monday.
- **Shares:** `software_daily` for the network and `/v1/blocks` with `pool` and `software` filters for each pool. No block in the window carried both marks or a zcashd mark. The history starts with Zakura's first marked block on July 14. In the five weeks before July 13, no block carried either mark.
- **Orphans:** pool rates are published at `/v1/mining/orphan-rates`. We draw no conclusion about either program from them.
- **Arrival times:** `lag_seconds` in `block_timing`, which covers all 103,670 blocks. Medians were read from quarter-second bins and rounded to 0.1 seconds.
- **Pools:** names are ZecBlock's attribution from payout addresses and coinbase notes. [How that works](/research/zcash-blocks-by-mining-pool).

To count one pool's blocks by mark, read `meta.page.total` in the response:

```bash
curl 'https://api.zecblock.com/v1/blocks?pool=Foundry%20USA&software=zebra&from=2026-11-24&to=2026-12-23&limit=1'
```
