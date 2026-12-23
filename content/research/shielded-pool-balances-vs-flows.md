---
title: "Why don't Zcash pool flows match pool balances?"
summary: "Ironwood's public flows were negative by 17,532 ZEC over 30 days while its balance grew by 231,062 ZEC. Public flows leave out moves between pools and mining rewards."
reviewed: "2026-12-23"
releaseAt: "2027-01-13"
category: "privacy"
sources:
  - label: "ZecBlock shielded pools page: flows and supply"
    url: "https://zecblock.com/pools"
  - label: "ZecBlock API: sources of Ironwood's balance change, Nov 23 to Dec 22, 2026"
    url: "https://api.zecblock.com/v1/shielded-pools/sources?pool=ironwood&from=2026-11-23&to=2026-12-22&granularity=month"
  - label: "ZecBlock SQL datasets flow_daily and value_pools_daily (Zift)"
    url: "https://zecblock.com/zift"
tags: ["shielded", "network", "developers"]
related: ["how-much-zec-is-shielded", "orchard-to-ironwood-migration", "zcash-hidden-amounts-are-not-zero"]
---

Public flows count ZEC moving between transparent addresses and a shielded pool. Pool balances count everything. When money moves from one shielded pool to another, the balance changes and the public flow figure doesn't.

For the 30 days from November 23 to December 22, 2026 UTC, the two pointed in opposite directions for Ironwood, Zcash's newest shielded pool. Public flows showed 17,532 ZEC leaving. The balance rose by 231,062 ZEC.

## The same month, measured twice

| Ironwood, Nov 23 to Dec 22, 2026 | ZEC |
|---|---|
| Public shielding | 470,188.13 |
| Public deshielding | 487,720.23 |
| Net public flow | −17,532.10 |
| Balance at close of Nov 22 (block 3,601,585) | 4,188,651.52 |
| Balance at close of Dec 22 (block 3,705,240) | 4,419,713.09 |
| Change in balance | +231,061.58 |

Differences are taken before rounding, so the last digit can be off by one.

Somebody who read only the first half would report that people were pulling out of Ironwood. Somebody who read only the second would report a wave of newly shielded ZEC. Both would be mistaken.

## Where the missing 248,594 ZEC came from

ZecBlock's `sources` endpoint classifies every zatoshi (a hundred-millionth of a ZEC) that enters or leaves a pool, including the parts that never touch a transparent address.

```bash
curl 'https://api.zecblock.com/v1/shielded-pools/sources?pool=ironwood&from=2026-11-23&to=2026-12-22&granularity=month'
```

Trimmed; the response wraps this in `data`, as every response here does:

```json
{
  "pool": "ironwood",
  "unit": "zatoshi",
  "coverage": { "completeDays": 30, "partialDays": 0, "uncoveredDays": 0 },
  "totals": {
    "inZat": "72069663813202",
    "outZat": "48963506049014",
    "netZat": "23106157764188"
  }
}
```

The net is 231,061.57764188 ZEC, the same as the balance change to the last zatoshi. That lets you walk from one figure to the other:

| Step | ZEC |
|---|---|
| Net public flow, filed under Ironwood | −17,532.10 |
| Moved in from Sapling | +164,083.37 |
| Moved in from Orchard | +83,528.65 |
| Moved out to Sapling, before it closed to deposits | −356.36 |
| Block rewards paid straight into Ironwood | +2,830.08 |
| Fees paid from Ironwood | −5.94 |
| Classification differences | −1,486.12 |
| Change in balance | +231,061.58 |

Moves between pools account for almost all of it. Block rewards paid directly to a shielded address have no transparent side either, so flows miss those too.

The last step exists because the two series sort some transactions differently. When a transaction changes more than one pool's balance, the flow series files it under `mixed`, while `sources` splits it between the pools. The flow series also counts the net amount crossing the boundary, so a withdrawal there can include its fee.

## Look at all pools together

Moves between pools cancel out when you add the pools up, since what leaves one arrives in another. The two methods then nearly agree.

| All pools, same 30 days | ZEC |
|---|---|
| Net public flow | −28,853.50 |
| Change in total shielded balance | −26,032.64 |

The balance fell by 2,820.86 ZEC less than public flows suggest. That is the 2,830.08 ZEC of rewards paid into Ironwood, less about 9 ZEC of fees.

Across all four pools, then, shielded balances fell by 26,032.64 ZEC, about half a percent, while more than nine times as much changed pools.

## Which one should you use?

For how much ZEC is shielded, use balances: `/v1/shielded-pools/overview` for now or `/v1/shielded-pools/history` for past days.

For whether people are shielding or withdrawing, use public flows across all pools:

```bash
curl 'https://api.zecblock.com/v1/shielded-pools/flows?period=30d&format=zatoshi'
```

There is one entry per UTC day under `data.points`:

```json
{
  "date": "2026-12-22",
  "shield": "1756197612313",
  "deshield": "2063279758888",
  "net": "-307082146575",
  "shieldTx": 1040,
  "deshieldTx": 1010
}
```

For why one pool's balance changed, use `sources`.

On the site, [zecblock.com/pools](https://zecblock.com/pools) has a section for each.

## Mistakes that produce a wrong number

Don't add up balances over time. A balance is a stock, and adding Monday's to Tuesday's counts the same ZEC twice. Subtract the first from the last instead.

Don't compare one pool's flow with total balances. The `flows` endpoint takes a `pool` parameter and defaults to `all`, so check which one you asked for.

Don't include today by accident. The flow response normally ends with the current UTC day so far, and a day without records may be missing. Select the dates you want by `date` and count them, rather than dropping the last row.

Don't treat gross flow as unique money. 470,188 ZEC of shielding isn't 470,188 different coins. Mining pools send rewards in and bring them out again within minutes, and each loop adds to both sides.

Don't read an outflow as a sale. Deshielding only shows ZEC arriving at a transparent address.

## Reproduce the table

Both queries run in [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, or through `sql_query` on the MCP server. The first gives the flows:

```sql
SELECT pool, direction, sum(records) AS records,
  sum(amount) AS zatoshis, sum(missing_amounts) AS missing
FROM flow_daily
WHERE date >= '2026-11-23' AND date <= '2026-12-22'
GROUP BY 1, 2 ORDER BY 1, 2
```

`missing` was 0 in every row, so no amount was skipped. The second gives the balances:

```sql
SELECT date, height, sprout, sapling, orchard, ironwood,
  sprout + sapling + orchard + ironwood AS shielded
FROM value_pools_daily
WHERE date IN ('2026-11-22', '2026-12-22')
ORDER BY date
```

| Zatoshis | Ironwood | All shielded |
|---|---|---|
| Close of Nov 22 | 418865151618100 | 493813857731593 |
| Close of Dec 22 | 441971309382288 | 491210593671945 |
| Difference | 23106157764188 | −2603264059648 |

The balance dataset starts on September 28, 2026. How complete the older flow records are hasn't been independently checked, so be more careful with comparisons that go back years.
