---
title: "How concentrated is Zcash mining?"
summary: "Two operators, ViaBTC and Foundry USA, found 54.72% of Zcash blocks in the 30 days to December 23, 2026. Count by pool name and it takes three, because ViaBTC mines under two names."
reviewed: "2026-12-23"
releaseAt: "2026-12-28"
category: "mining"
sources:
  - label: "ZecBlock mining concentration"
    url: "https://zecblock.com/mining/concentration"
  - label: "ViaBTC: public ZEC block list"
    url: "https://www.viabtc.com/res/pool/ZEC/block?limit=50"
  - label: "ZecBlock Research: Zcash mining pools, block by block"
    url: "https://zecblock.com/research/zcash-blocks-by-mining-pool"
  - label: "ZecBlock REST API: GET /v1/mining/pool-distribution"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock SQL workspace (Zift)"
    url: "https://zecblock.com/zift"
tags: ["mining", "concentration", "mining pools", "network", "api"]
related: ["zcash-mining-software-coinbase-tags", "why-zcash-miner-transfers-are-not-sales", "zcash-reorgs-orphans-and-observer-blocks"]
---


Two operators find more than half of Zcash's blocks. In the 30 days to December 23, 2026 (17:36 UTC), ViaBTC found 29.03% and Foundry USA found 25.69%, which makes 54.72% together.

A plain list of pools hides this. By name, Foundry USA comes first and it takes three pools to pass half. ViaBTC takes the lead once you add up the two names it mines under.

## One company, two names

ViaBTC's blocks pay two different addresses, which ZecBlock lists as ViaBTC and ViaBTC-Solo. Both show up in [ViaBTC's own block list](https://www.viabtc.com/res/pool/ZEC/block?limit=50).

| Counted by name | Share | Counted by operator | Share |
|---|---:|---|---:|
| Foundry USA | 25.69% | ViaBTC (both names) | 29.03% |
| ViaBTC | 17.37% | Foundry USA | 25.69% |
| F2Pool | 13.55% | F2Pool | 13.55% |
| Luxor | 12.44% | Luxor | 12.44% |
| ViaBTC-Solo | 11.66% | AntPool | 5.29% |

There were 103,608 blocks in the period. 732 of them, or 0.71%, couldn't be matched to any pool.

## How many does it take to reach half?

People often sum up concentration with the Nakamoto coefficient, the smallest number of parties that together hold more than half.

By name, it is 3:

```text
Foundry USA 26,618 + ViaBTC 17,995            = 44,613   43.06%
                   + F2Pool 14,034            = 58,647   56.60%
```

By operator, it is 2:

```text
ViaBTC 30,079 + Foundry USA 26,618            = 56,697   54.72%
```

ZecBlock reports the operator version. Blocks we can't match stay in the total, but we never treat them as one big miner, because they could belong to many different people.

The result depends on knowing who is behind each name. If two other pools turn out to have the same owner, concentration is higher than this shows.

## Who leads changes, the total barely does

ViaBTC found more blocks than Foundry USA on each of the 26 days from November 23 to December 18, 2026. Foundry USA was ahead on the next four. On all 30 days, the two together found more than half.

A single day is partly luck, so use a week or a month to judge a trend.

A pool's share isn't one miner's share, either. Pools combine the work of many separate miners, who can switch to another pool.

## Get the numbers

The [concentration page](https://zecblock.com/mining/concentration) shows operators, daily shares and the coefficient. From the API:

```bash
curl 'https://api.zecblock.com/v1/mining/pool-distribution?period=30d'
```

Trimmed; the response wraps this in `data`:

```json
{
  "totalBlocks": 103608,
  "unattributedBlocks": 732,
  "nakamotoCoefficient": 2,
  "operators": [
    { "name": "ViaBTC", "blocks": 30079, "pools": ["ViaBTC", "ViaBTC-Solo"], "share": 0.2903154196587136 },
    { "name": "Foundry USA", "blocks": 26618, "pools": ["Foundry USA"], "share": 0.2569106632692456 }
  ]
}
```

`pools` in the same response has the version by name. The 30 days end when you ask, so your figures will be a little different. If the known operators together don't reach half, `nakamotoCoefficient` is `null`.

For daily shares over fixed dates, use SQL in [Zift](https://zecblock.com/zift), ZecBlock's query workspace:

```sql
SELECT date,
  CASE WHEN pool = 'ViaBTC-Solo' THEN 'ViaBTC' ELSE pool END AS operator,
  sum(blocks) AS blocks,
  round(100.0 * sum(blocks) / max(day_blocks), 2) AS share_pct
FROM mining_daily
WHERE date >= '2026-11-23' AND date <= '2026-12-22'
  AND pool IN ('ViaBTC', 'ViaBTC-Solo', 'Foundry USA')
GROUP BY 1, 2
ORDER BY date DESC, blocks DESC
```

`day_blocks` is every block that day, including unmatched ones. If you remove the pool filter, unmatched blocks appear as `Unknown`. Keep that row separate.

A block doesn't say who mined it. We match pools by the address they are paid at, and otherwise by the note they leave in the block, which anyone could copy.
