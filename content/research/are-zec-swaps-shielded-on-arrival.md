---
title: "How much swapped ZEC is shielded when it arrives?"
summary: "About 74% of ZEC delivered by NEAR 1Click swaps in the 30 days to December 23, 2026 was shielded: 57% landed directly in a shielded pool and 17% was shielded on its next spend."
reviewed: "2026-12-23"
releaseAt: "2026-12-29"
category: "exchanges-and-swaps"
sources:
  - label: "ZecBlock cross-chain swaps"
    url: "https://zecblock.com/crosschain"
  - label: "ZecBlock API: GET /v1/crosschain/shielding"
    url: "https://api.zecblock.com/v1/crosschain/shielding?period=30d"
tags: ["swaps", "shielded", "privacy"]
related: ["zcash-cross-chain-swap-volume", "where-deshielded-zec-goes", "zcash-rich-list-what-it-hides"]
---

About three quarters of it. In the 30 days to December 23, 2026, swaps through NEAR 1Click, a cross-chain swap service, delivered 84,829.62 ZEC to Zcash addresses that ZecBlock could follow. Of that, 74.24% was shielded either on arrival or the first time it was spent.

## What happened to the delivered ZEC

| Outcome | ZEC | Share |
|---|---|---|
| Delivered straight into a shielded pool | 48,763.02 | 57.48% |
| Delivered to a transparent address, then shielded by its next spend | 14,216.39 | 16.76% |
| Still sitting where it was delivered | 10,950.00 | 12.91% |
| Moved on to other transparent addresses | 10,900.22 | 12.85% |

None of it went to an address we label as an exchange or bridge in that next spend.

When ZEC arrived at a transparent address and was shielded next, the median time between the two was 8.9 minutes. One in ten took more than 10.5 hours. The short median suggests that much of this is routine: ZEC lands on a transparent address and is swept into a pool soon after.

## Is direct shielded delivery growing?

No. The total has held at about 74%, but direct delivery fell from 68% of value in the previous 60 days to 57%, and shielding on the next spend rose from 6% to 17%.

Larger swaps account for the change. By number of swaps, direct delivery barely moved: 49.3% in the previous 60 days, 48.5% in the last 30.

## Does it depend on the source chain?

Yes, quite a lot. These are the source chains with at least 300 swaps in the 30 days:

| Source chain | Swaps | Share of ZEC shielded |
|---|---|---|
| Arbitrum | 357 | 93.86% |
| Solana | 1,838 | 91.30% |
| Base | 1,184 | 90.05% |
| TRON | 1,148 | 79.05% |
| BNB Smart Chain | 792 | 78.90% |
| Ethereum | 2,679 | 68.89% |
| Bitcoin | 968 | 62.65% |

These shares are weighted by value, so a few large swaps can move a chain's number. They don't measure how much users of each chain care about privacy. The wallet or app used for the swap often picks the delivery address type, and the apps differ from chain to chain.

## Why direct delivery is better for privacy

A swap that pays a shielded address leaves no public Zcash address to follow, although the swap provider's own record can still show the amount and the source.

A swap that pays a transparent address publishes both the amount and the address on Zcash. Shielding a few minutes later helps from then on, but the arrival and the shielding transaction stay visible, with similar amounts and a short gap between them. If your wallet gives you a choice, use a shielded address as the destination.

## Get the numbers from the API

The [cross-chain page](https://zecblock.com/crosschain) shows this as a chart. The endpoint accepts `30d`, `90d`, `1y` or `all`:

```bash
curl -s 'https://api.zecblock.com/v1/crosschain/shielding?period=30d' \
  | jq '.data.summary'
```

Trimmed; the response wraps this in `data`:

```json
{
  "swaps": 9795,
  "coveredSwaps": 9788,
  "swapCoverage": 0.9993,
  "coveredZat": "8482962165535",
  "shieldedZat": "6297941072599",
  "shieldedRate": 0.7424,
  "breakdownZat": {
    "shieldedOnArrival": "4876301709072",
    "shieldedAfter": "1421639363527",
    "held": "1094999548421",
    "exchange": "0",
    "bridge": "0",
    "transferred": "1090021544515",
    "postQuantum": "0"
  },
  "shieldedArrivals": 4745
}
```

Fields ending in `Zat` are exact zatoshis as strings, with 100,000,000 zatoshis to 1 ZEC. `shieldedRate` is a fraction, so 0.7424 is 74.24%. The same response has `byChain`, `daily` and `timeToShield`. To compare with the previous 60 days, subtract the `30d` amounts from the `90d` ones.

## What the rate covers

This is one provider. THORChain, Maya and centralized exchanges are not in it, so it isn't a rate for all swapped ZEC. Another 298 NEAR swaps were credited to a balance inside NEAR Intents and never reached a Zcash address, so they are excluded.

The true figure is more likely to be higher than 74% than lower. We follow one step only: ZEC that moves to a second transparent address and is shielded from there counts as transferred. ZEC still held can also be shielded later, and we recheck it for up to 120 days, so a past day's rate can rise.

The total here is a little larger than the 83,913.02 ZEC that ZecBlock's swap volume figures show coming in through NEAR 1Click over 30 days. The window here starts at a day boundary, late on November 22, while the volume window starts exactly 30 days before the request. Transparent deliveries here also use the amount on the chain instead of the provider's.
