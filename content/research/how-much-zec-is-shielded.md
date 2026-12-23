---
title: "How much ZEC is shielded right now?"
summary: "At the close of December 22, 2026 UTC, 4,912,105.94 ZEC was in shielded pools, 28.71% of all ZEC in existence. Ironwood held 90% of it. Here is how to get today's figure."
reviewed: "2026-12-23"
releaseAt: "2026-12-23"
category: "privacy"
sources:
  - label: "ZecBlock shielded pools page"
    url: "https://zecblock.com/pools"
  - label: "ZecBlock API: GET /v1/shielded-pools/overview"
    url: "https://api.zecblock.com/v1/shielded-pools/overview"
  - label: "ZecBlock SQL dataset value_pools_daily (Zift)"
    url: "https://zecblock.com/zift"
  - label: "ZIP 219: no new value into Sapling"
    url: "https://zips.z.cash/zip-0219"
  - label: "ZIP 258: NU6.3 and the Ironwood pool"
    url: "https://zips.z.cash/zip-0258"
tags: ["shielded", "network", "privacy"]
related: ["shielded-pool-balances-vs-flows", "zcash-transactions-using-ironwood", "orchard-to-ironwood-migration"]
---

At the close of December 22, 2026 UTC, 4,912,105.94 ZEC sat in Zcash's shielded pools. That is 28.71% of all the ZEC in existence. Ironwood, the newest pool, held 90% of it.

For the current number, open [zecblock.com/pools](https://zecblock.com/pools). The page refreshes every five minutes.

## Where every ZEC is

These balances come from the node's own accounting at block 3,705,240, the last one of December 22.

| Where | ZEC | Share of all ZEC |
|---|---|---|
| Ironwood | 4,419,713.09 | 25.83% |
| Sapling | 245,941.62 | 1.44% |
| Orchard | 234,227.01 | 1.37% |
| Sprout | 12,224.21 | 0.07% |
| Shielded total | 4,912,105.94 | 28.71% |
| Transparent | 12,112,936.62 | 70.79% |
| Development lockboxes | 85,396.56 | 0.50% |
| All ZEC | 17,110,439.12 | 100% |

The lockboxes hold part of each block reward that has been set aside for development and not yet paid out. There are two of them, and the row is their sum. The API calls them `lockbox` and `fdldf`.

The rows are rounded, so adding them by hand can be 0.01 ZEC out. The unrounded balances add up to the total supply exactly, to the zatoshi (1 ZEC is 100,000,000 zatoshis).

That works even though individual shielded balances are secret. Every transaction has to declare how much value it moves into or out of each pool, so the running sum is public. Who owns what inside the pool isn't.

## Get the current figure from the API

```bash
curl 'https://api.zecblock.com/v1/shielded-pools/overview'
```

The response at 17:36 UTC on December 23, 2026. Trimmed; the response wraps this in `data`.

```json
{
  "current": {
    "sprout": 1222421094946,
    "sapling": 24533334041861,
    "orchard": 23419443743523,
    "ironwood": 441486068380443,
    "transparent": 1211947061281766,
    "lockbox": 8471006085654,
    "fdldf": 94795818166,
    "shielded": 490661267260773,
    "chainSupply": 1711174026279709,
    "updatedAt": "2026-12-23T17:32:07.790Z"
  }
}
```

Everything is in zatoshis, so divide by 100,000,000. That gives 4,906,612.67 ZEC shielded, or 28.67% of supply. Check `updatedAt` to see how old the figure is.

In this live response the pools can add up to slightly more or less than `chainSupply`, because the two are read separately. Here the gap is 1.04 ZEC. When you need the parts to match exactly, use the daily closes, which are all taken at one block:

```sql
SELECT date, height, transparent, sprout, sapling, orchard, ironwood,
  lockbox, fdldf, chain_supply
FROM value_pools_daily
WHERE date IN ('2026-11-22', '2026-12-22')
ORDER BY date
```

That query produced the table above. It runs in [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, or through the `sql_query` tool on ZecBlock's MCP server. The dataset starts on September 28, 2026.

For a longer chart, `/v1/shielded-pools/history?period=1y&format=zatoshi` goes back further. It picks its closing block differently, so a given day can differ slightly.

## Is the shielded share growing?

Not over this month. Between the closes of November 22 and December 22, shielded balances fell by 26,032.64 ZEC.

| Pool | Change |
|---|---|
| Ironwood | +231,061.58 ZEC |
| Sapling | −171,852.07 ZEC |
| Orchard | −85,242.15 ZEC |
| Sprout | 0 |

Ironwood's gain is mostly money that was already shielded. ZecBlock's `sources` endpoint traces 247,612.02 ZEC arriving from Sapling and Orchard in those 30 days, more than the whole increase.

Over a longer stretch the total has grown. The four pools held 4,275,185.99 ZEC on July 27, 2026, the day before Ironwood opened.

## Why there are four pools

Each pool is a generation of Zcash's shielded design, and they all hold the same ZEC.

| Pool | What you can do with it now |
|---|---|
| Ironwood | Opened July 28, 2026. The only pool that accepts new deposits |
| Orchard | Closed to deposits since July 28, 2026. Withdrawals still work |
| Sapling | Closed to deposits since NU8, the network upgrade of December 17, 2026. Withdrawals still work |
| Sprout | Can no longer be spent. Its balance still counts as issued ZEC |

So Orchard and Sapling can only shrink. A falling balance there is what the rules now force.

## Which percentage should you quote?

Say what you divided by. Over all issued ZEC it is 28.71%. Leave out the development lockboxes and it is 28.85%. The supply breakdown on ZecBlock's pools page divides by the 21 million cap instead, so its percentages are lower.

The share of transactions that are shielded is a different number: 44.6% over the same 30 days. One measures where ZEC is stored and the other what people do.

## What the total can't tell you

It doesn't say how many people hold shielded ZEC, or how much belongs to exchanges and companies. ZEC whose keys are lost stays in its pool's balance too, and nobody can count it.
