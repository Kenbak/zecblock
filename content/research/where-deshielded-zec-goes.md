---
title: "Where does ZEC go after it leaves a shielded pool?"
summary: "Mostly on to other transparent addresses. Of 518,899 ZEC deshielded between November 23 and December 23, 2026, 74% was transferred, 13% had not moved and 8% was shielded again."
reviewed: "2026-12-23"
releaseAt: "2027-01-18"
category: "privacy"
sources:
  - label: "ZecBlock turnstile tracker"
    url: "https://zecblock.com/turnstile"
  - label: "ZecBlock API: GET /v1/shielded-pools/turnstile"
    url: "https://api.zecblock.com/v1/shielded-pools/turnstile?since=2026-11-23"
tags: ["shielded", "privacy", "network"]
related: ["are-zec-swaps-shielded-on-arrival", "zcash-rich-list-what-it-hides", "dormant-zec-coin-age"]
---

Most of it moves on to other transparent addresses. ZecBlock tracked 518,898.52 ZEC leaving shielded pools between November 23 and December 23, 2026 (17:35 UTC), and 74.05% was sent on to an address with no exchange or bridge label. Only 4.50% went to a labeled exchange wallet in its next transaction. That 4.50% is what we could identify, so the real share reaching exchanges is probably higher.

## The breakdown

| What happened next | ZEC | Share |
|---|---|---|
| Transferred to other transparent addresses | 384,247.94 | 74.05% |
| Still held, not spent yet | 68,588.87 | 13.22% |
| Shielded again | 41,339.09 | 7.97% |
| Sent to a labeled exchange | 23,342.01 | 4.50% |
| Paid into Bonsai coins | 1,380.62 | 0.27% |
| Sent to a labeled bridge | 0 | 0% |

This covers 27,824 transactions. Bonsai coins are the post-quantum transparent coins added in the NU8 upgrade. The zero for bridges means no next spend paid an address we have labeled as a bridge, so ZEC bridged through an unlabeled address would show up as transferred.

## How the tracking works

When ZEC leaves a shielded pool, it lands in transparent outputs that anyone can see. ZecBlock takes each of those outputs and looks for the transaction that spends it. That gives one step of history, and the outcome comes from that step alone. The first rule that fits wins:

1. No spending transaction yet: held.
2. The spending transaction puts value into a shielded pool: reshielded.
3. It pays an address labeled as an exchange: exchange.
4. It pays an address labeled as a bridge: bridge.
5. It does something else, such as paying another transparent address: transferred. Bonsai payments get their own row.

The order matters. A transaction that both shields value and pays an exchange counts as reshielded, for the full value of the output it spends.

## Why "transferred" is so large

It is the category for everything we can't name. It includes payments to people, moves between someone's own addresses, unlabeled exchange deposit addresses, and services we don't know about.

It also includes ZEC that reaches an exchange in two steps. Someone who withdraws from a pool to their own address, then moves the coins to another of their addresses, then deposits them, shows up as transferred.

The exchange row has a related gap. If a pool withdrawal pays an exchange's deposit address directly, the tracked output is already at the exchange. It counts as held until the exchange moves it, and as exchange only if that move pays a labeled exchange wallet.

## Does deshielding mean selling?

No. Most of this ZEC wasn't seen arriving at an exchange, and arriving at one doesn't show that a trade took place. People deshield to pay someone who only accepts transparent addresses, to swap into another asset, to move between wallets or to consolidate funds.

Deshielding makes the amount and the receiving address public. If the same amount is shielded again soon afterward, an observer can guess that the two are linked. The 7.97% that was shielded again went through that exposed step.

## Query it yourself

The [turnstile tracker](https://zecblock.com/turnstile) charts this by day. The API takes a start date:

```bash
curl -s 'https://api.zecblock.com/v1/shielded-pools/turnstile?since=2026-11-23' \
  | jq '.data.summary'
```

Trimmed; the response wraps this in `data`:

```json
{
  "totalDeshielded": 518898.52270987,
  "totalHeld": 68588.86857764,
  "totalReshielded": 41339.08544419,
  "totalExchange": 23342.01274532,
  "totalBridge": 0,
  "totalTransferred": 384247.93535806,
  "totalPostQuantum": 1380.62058466,
  "txCount": 27824
}
```

Amounts here are in ZEC. Alongside `summary`, the `timeseries` array has one entry per UTC day. There is no end date parameter: the window always runs up to the latest update, given in `lastUpdated`, so the last day is partial.

Without `since`, the window starts on January 1, 2020. That total was 44,535,365.84 ZEC on December 23, 2026, far more than the amount of ZEC in existence, because the same coins can leave a pool many times.

## Recent days always look more "held"

Each day in the series is grouped by when the ZEC left the pool, and the outcome is whatever we know now. Coins that are held today become transferred, exchange or reshielded when they are spent. Comparing yesterday with a day last year mostly compares how long each had to move.

A daily job rechecks the last 120 days. A spend older than that is picked up only when the history is rebuilt.

## What is left out

Only transactions funded entirely from a shielded pool are counted. If a transaction also spends transparent coins, there is no clean way to say which output came from the pool, so it is excluded. The total is therefore smaller than all public deshielding.

Labels come from ZecBlock's own identification work and are incomplete. Adding one can move value from transferred to exchange when that history is recomputed.
