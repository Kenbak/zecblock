---
title: "How much ZEC is dormant, and how is coin age measured?"
summary: "1,568,837 transparent ZEC, or 12.95%, had not moved for two years as of December 22, 2026, down from 26.89% two years earlier. The age of shielded ZEC cannot be measured."
reviewed: "2026-12-23"
releaseAt: "2027-01-18"
category: "network"
sources:
  - label: "ZecBlock valuation and coin age"
    url: "https://zecblock.com/valuation"
  - label: "ZecBlock chart: ZEC supply by age"
    url: "https://zecblock.com/charts/hodl-waves"
  - label: "ZecBlock API: GET /v1/valuation/dormancy"
    url: "https://api.zecblock.com/v1/valuation/dormancy?period=30d"
  - label: "ZecBlock SQL dataset utxo_daily (Zift)"
    url: "https://zecblock.com/zift"
tags: ["network", "valuation", "sql"]
related: ["zcash-rich-list-what-it-hides", "where-deshielded-zec-goes", "zatoshi-float-parsing-bugs"]
---

As of the end of December 22, 2026 (UTC), 1,568,836.54 transparent ZEC had not moved for at least two years. That is 12.95% of all transparent ZEC, meaning coins at public addresses. Shielded ZEC has no visible age, so it is outside that figure.

## Old ZEC has been shrinking

| Date | Transparent ZEC | Unmoved for 2 years or more | Share |
|---|---|---|---|
| December 22, 2024 | 13,939,117.66 | 3,748,037.43 | 26.89% |
| December 22, 2025 | 11,613,911.00 | 2,015,951.15 | 17.36% |
| December 22, 2026 | 12,112,936.62 | 1,568,836.54 | 12.95% |

At least 58% of the coins that were already two years old in late 2024 have been spent since. Spent does not mean sold. An owner who shields old coins, or moves them to a new wallet, resets the clock in the same way.

You can run the query in [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, or with the `sql_query` tool on its MCP server:

```sql
SELECT date,
  round(unspent::numeric / 100000000, 2) AS transparent_zec,
  round(age_gt_2y::numeric / 100000000, 2) AS older_than_2y_zec,
  round(100.0 * age_gt_2y / unspent, 2) AS pct
FROM utxo_daily
WHERE date IN ('2024-12-22', '2025-12-22', '2026-12-22')
ORDER BY date
```

`utxo_daily` splits transparent ZEC into six age bands per day, going back to October 2016. The amounts are balances at the end of a day, so compare dates and never sum them.

## Is dormant ZEC lost?

Some of it may be. A coin that hasn't moved in years might belong to someone patient, or its keys might be gone, and the chain looks the same in both cases. Any figure for "lost ZEC" based on age is a guess with a cutoff date.

## Coin days destroyed and dormancy

The age bands show what is sitting still. Two other measures show what woke up.

Coin days destroyed (CDD) multiplies each spent amount by the days it had been held. Spending 10 ZEC held for 100 days destroys 1,000 coin days. It gives weight to large, old coins.

Average dormancy in ZecBlock's data is the mean age of the outputs spent that day, counting every output once whatever its size. An output of 0.001 ZEC counts as much as one of 10,000 ZEC.

They can disagree sharply. Here are two consecutive days in December 2026:

| Date (UTC) | Coin days destroyed | Average dormancy | Outputs spent |
|---|---|---|---|
| December 16 | 94,230,470 | 160.2 days | 11,434 |
| December 17 | 17,206,670 | 1,261.6 days | 23,789 |

On December 17 the average spent output was almost three and a half years old, which sounds like a wave of old holders waking up. But coin days destroyed fell by 82%, because the day's old outputs were many and small. Look at CDD if you care about value, and at dormancy if you care about how many old outputs moved.

## How much old ZEC woke up on a given day?

The dormancy endpoint gives the amounts by age:

```bash
curl -s 'https://api.zecblock.com/v1/valuation/dormancy?period=30d' \
  | jq '.data.points[-1]'
```

Trimmed; the response wraps this in `data`:

```json
{
  "date": "2026-12-22",
  "cdd": 29712167.617059935,
  "avgDormancy": 219.48157297777692,
  "spentCount": 15720,
  "revived1_2y": 547.82081151,
  "revived2_3y": 5787.79336869,
  "revived3_5y": 14283.66417837,
  "revivedGt5y": 63.10667364,
  "revived": 20682.38503221
}
```

On December 22, 2026, 20,682.39 ZEC that had been still for at least a year was spent, and 14,283.66 of it was between three and five years old. The `revived` fields are in ZEC and `cdd` is in ZEC-days.

`period` accepts `30d`, `90d`, `180d`, `1y`, `2y` and `all`. Anything else, including `7d`, silently returns one year. The response's `period` field then says `365d`, so check it. Only completed UTC days are included.

The [valuation page](https://zecblock.com/valuation) and the [supply by age chart](https://zecblock.com/charts/hodl-waves) show the same data as pictures.

## What to be careful about

A big spike is often one entity. The largest day of coin days destroyed in the past year was October 30, 2026, at 215 million. An exchange reorganizing its cold storage can produce a day like that with no change of owner, so look at the largest transactions before you describe a spike as selling. Change counts too: spending part of an old output resets the age of all of it.

Shielding also changes the picture. At the end of December 22, 2026, 4,912,105.94 ZEC was in shielded pools, 28.71% of the supply. When old coins are shielded they leave the age bands, and when they come out again they count as new. A fall in old transparent ZEC can therefore mean that holders shielded it and kept it.
