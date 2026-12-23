---
title: "How much ZEC is swapped cross-chain on NEAR, THORChain and Maya?"
summary: "In the 30 days to December 23, 2026, ZecBlock indexed 195,941 ZEC of swaps through NEAR 1Click, 11,816 on THORChain and 1,852 on Maya. The three can overlap, so don't add them."
reviewed: "2026-12-23"
releaseAt: "2027-01-12"
category: "exchanges-and-swaps"
sources:
  - label: "ZecBlock cross-chain swaps"
    url: "https://zecblock.com/crosschain"
  - label: "ZecBlock API: GET /v1/crosschain/analytics (NEAR 1Click)"
    url: "https://api.zecblock.com/v1/crosschain/analytics?period=30d"
  - label: "ZecBlock API: GET /v1/crosschain/venues/analytics (THORChain)"
    url: "https://api.zecblock.com/v1/crosschain/venues/analytics?venue=thorchain&period=30d"
  - label: "ZecBlock API: GET /v1/crosschain/venues/analytics (Maya)"
    url: "https://api.zecblock.com/v1/crosschain/venues/analytics?venue=maya&period=30d"
  - label: "Zashi CrossPay announcement, Zcash Community Forum"
    url: "https://forum.zcashcommunity.com/t/private-cross-chain-payments-with-zashi-crosspay/52189"
tags: ["swaps", "network", "developers"]
related: ["are-zec-swaps-shielded-on-arrival", "where-deshielded-zec-goes", "zatoshi-float-parsing-bugs"]
---

NEAR 1Click carries the most by a wide margin: 195,940.68 ZEC across 26,324 successful swaps in the 30 days to December 23, 2026. THORChain handled 11,815.95 ZEC and Maya 1,852.12 ZEC over the same period.

Keep the three figures separate. Adding them would double-count some trades.

## The three venues side by side

These cover the thirty days to December 23, 2026, 17:36 UTC. Only successful swaps between ZEC and another asset are counted.

| | NEAR 1Click | THORChain | Maya |
|---|---|---|---|
| Successful swaps | 26,324 | 1,679 | 1,089 |
| Volume (ZEC) | 195,940.68 | 11,815.95 | 1,852.12 |
| Into ZEC | 83,913.02 | 9,437.63 | 1,480.28 |
| Out of ZEC | 112,027.65 | 2,378.32 | 371.84 |
| Median swap (USD) | $167.74 | $320.98 | $87.26 |
| Refunded | 351 | 160 | 24 |

The direction differs. More ZEC left than arrived through NEAR 1Click, by about 28,115 ZEC. On THORChain and Maya, most of the volume was swapped into ZEC.

A swap out of ZEC can be a payment as well as a sale. The Zodl wallet (formerly Zashi) has a feature called [CrossPay](https://forum.zcashcommunity.com/t/private-cross-chain-payments-with-zashi-crosspay/52189) that pays someone in a stablecoin or another asset from your ZEC balance, and it settles as a NEAR swap. In this window the busiest route on NEAR 1Click was ZEC to USDT on TRON, with 2,292 swaps.

## Why you should not add them up

Swaps can appear twice. An aggregator can route a trade through another venue, and the same trade can then show up both in the aggregator's records and in the venue's. ZecBlock reports how many of a venue's records lack the identifiers needed to resolve this, in `coverage.unresolvedOverlapIdentity`. On December 23, 2026 it was 874 for THORChain and 486 for Maya, across the full indexed history.

The dollar figures are also measured differently. NEAR figures use the dollar value reported on the source side of the swap. THORChain and Maya figures multiply the source amount by the price the venue reported when the swap began. In this window, 16 THORChain swaps had no price. They are counted in `missing_usd` and left out of the dollar total, so that total is a little low.

History starts at different times too. Our NEAR records begin on March 30, 2025, Maya on May 21, 2025, and THORChain on October 2, 2026. A chart that stacks them would show a jump in October that is partly just the start of a feed.

If you need one headline, name the venue: "195,941 ZEC through NEAR 1Click in 30 days".

## Get swap volume from the API

The [cross-chain page](https://zecblock.com/crosschain) has the charts and individual swaps. The API needs no key. NEAR 1Click has its own endpoint:

```bash
curl -s 'https://api.zecblock.com/v1/crosschain/analytics?period=30d' \
  | jq '.data.summary | {swaps, volume_zec, inflow_zec, outflow_zec, median_usd}'
```

Trimmed; the response wraps this in `data`:

```json
{
  "swaps": 26324,
  "volume_zec": "195940.67535725",
  "inflow_zec": "83913.02098987",
  "outflow_zec": "112027.65436738",
  "median_usd": "167.7415183675"
}
```

For the other two, `venue` is required and must be `thorchain` or `maya`:

```bash
curl -s 'https://api.zecblock.com/v1/crosschain/venues/analytics?venue=thorchain&period=30d' \
  | jq '.data.summary | {swaps, volume_zec, inflow_zec, outflow_zec, missing_usd}'
```

```json
{
  "swaps": 1679,
  "volume_zec": "11815.950549120000000000000000",
  "inflow_zec": "9437.62971929000000000000",
  "outflow_zec": "2378.320829830000000000000000",
  "missing_usd": 16
}
```

Amounts are decimal strings in ZEC. Keep them as strings or decimals, because the trailing digits don't survive a conversion to floating point.

The window rolls: it starts 30 days before your request, to the second, so two calls a minute apart can differ slightly. Store the `start` and `end` from the response next to any figure you save.

## What these numbers leave out

Centralized exchanges are not here, and neither are swap services we don't index. On THORChain and Maya, a swap that was partly refunded is kept as a separate outcome and excluded from successful volume.

Sender addresses are not people. NEAR shows 7,302 of them for this window, but one person can use many and one address can belong to a service.

ZecBlock's figures for how much swapped ZEC ends up shielded show slightly more ZEC arriving through NEAR 1Click, 84,829.62 against the 83,913.02 here. That window starts at a day boundary, so it is some hours longer, and it uses on-chain amounts for transparent deliveries where this page uses the provider's.
