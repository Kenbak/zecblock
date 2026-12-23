---
title: "What percentage of Zcash transactions are shielded?"
summary: "44.6% of Zcash transactions used a shielded pool between November 23 and December 22, 2026. Ironwood, the newest pool, was in 41.5% of all transactions."
reviewed: "2026-12-23"
releaseAt: "2026-12-24"
category: "privacy"
featured: true
sources:
  - label: "ZecBlock pool activity chart"
    url: "https://zecblock.com/pools#activity"
  - label: "ZecBlock API: GET /v1/shielded-pools/activity"
    url: "https://api.zecblock.com/v1/shielded-pools/activity?period=30d"
  - label: "ZecBlock SQL dataset transactions (Zift)"
    url: "https://zecblock.com/zift"
tags: ["shielded", "network", "privacy"]
related: ["how-much-zec-is-shielded", "orchard-to-ironwood-migration", "zcash-hidden-amounts-are-not-zero"]
---

44.6% of Zcash transactions used a shielded pool between November 23 and December 22, 2026 UTC. That is 73,882 out of 165,499.

Nearly all of them used Ironwood, the pool that opened in July 2026. It was in 68,762 transactions, or 41.5% of the total.

## The numbers by pool

| Pool | Transactions | Share of all |
|---|---|---|
| Ironwood | 68,762 | 41.55% |
| Sapling | 5,011 | 3.03% |
| Orchard | 1,474 | 0.89% |
| Sprout | 0 | 0% |
| Sum of the rows | 75,247 | 45.47% |
| Used at least one pool | 73,882 | 44.64% |

The total is every confirmed transaction except the coinbase, the one in each block that pays the miner.

Don't add up the pools. A transaction that moves ZEC from Orchard to Ironwood touches both and is counted in both rows, so the sum comes out too high. In these 30 days 1,079 transactions used Ironwood and Orchard, 284 used Ironwood and Sapling, 9 used Orchard and Sapling, and 7 of those used all three.

## Get it from the API

```bash
curl 'https://api.zecblock.com/v1/shielded-pools/activity?period=30d'
```

This was the response on December 23, 2026; yours will cover later dates. Trimmed; the response wraps this in `data`.

```json
{
  "period": "30d",
  "startDate": "2026-11-23",
  "endDate": "2026-12-22",
  "totals": {
    "totalTransactions": 165499,
    "sprout": 0,
    "sapling": 5011,
    "orchard": 1474,
    "ironwood": 68762
  },
  "coverage": { "completeDays": 30, "expectedDays": 30 },
  "denominator": "canonical non-coinbase transactions",
  "overlappingPools": true
}
```

There is also one row per day under `points`. The period can be `7d`, `30d`, `90d` or `1y`, and it always ends with yesterday, so a half-finished day never drags the last point down.

`overlappingPools: true` is the API warning you not to sum the pools. If a day is incomplete its count is null, and the period total is null with it. A zero, as in the Sprout row, was measured.

The same chart is at [zecblock.com/pools#activity](https://zecblock.com/pools#activity), with a switch between counts and percentages. On the MCP server it is the `pool_activity` tool.

## Count each transaction once with SQL

The API gives per-pool counts but not the combined share. For that, use [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, or the MCP `sql_query` tool:

```sql
SELECT count(*) AS txs,
  count(*) FILTER (WHERE shielded) AS any_shielded,
  count(*) FILTER (WHERE ironwood) AS ironwood,
  count(*) FILTER (WHERE sapling) AS sapling,
  count(*) FILTER (WHERE orchard) AS orchard,
  count(*) FILTER (WHERE ironwood AND orchard) AS ironwood_orchard,
  count(*) FILTER (WHERE ironwood AND sapling) AS ironwood_sapling,
  count(*) FILTER (WHERE orchard AND sapling) AS orchard_sapling,
  count(*) FILTER (WHERE ironwood AND orchard AND sapling) AS all_three
FROM transactions
WHERE timestamp >= 1795392000 AND timestamp < 1797984000
```

The two timestamps are 00:00 UTC on November 23 and on December 23. The totals for Ironwood, Sapling and Orchard match the API exactly. The dataset has no separate column for Sprout, so the zero in the table comes from the API.

## Does the share move from day to day?

Yes, by a lot.

| Day (UTC) | All transactions | Used Ironwood | Ironwood share | Transparent only |
|---|---|---|---|---|
| Dec 20, 2026 | 3,817 | 1,902 | 49.8% | 1,897 |
| Dec 21, 2026 | 6,034 | 2,873 | 47.6% | 3,141 |
| Dec 22, 2026 | 7,126 | 2,760 | 38.7% | 4,347 |

Between December 20 and 22 the number of Ironwood transactions rose by 45% while its share fell by 11 points, because transparent-only transactions more than doubled. When you see the percentage fall, look at the counts before writing a headline.

## What "shielded" means in this count

It means the transaction contains a shielded part. Shielding from a public address, paying out to one, and paying another shielded user all count once each. So a withdrawal to an exchange counts here, even though its address and amount are public.

It doesn't count people. A mining pool that sweeps rewards into Ironwood many times a day weighs more than somebody who sends one payment a month.

It also isn't a measure of value. At the close of December 22, 28.7% of all ZEC was held in shielded pools, and Ironwood had 90% of that.
