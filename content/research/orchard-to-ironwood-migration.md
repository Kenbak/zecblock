---
title: "How far along is the Orchard to Ironwood migration?"
summary: "By December 22, 2026, Orchard's balance was down 93.6% since Ironwood opened. 3.39 million ZEC had moved to Ironwood and 234,227 ZEC was still in Orchard."
reviewed: "2026-12-23"
releaseAt: "2027-01-09"
category: "privacy"
sources:
  - label: "ZecBlock Ironwood migration tracker"
    url: "https://zecblock.com/ironwood"
  - label: "ZecBlock API: where Orchard's ZEC went, July 28 to December 22, 2026"
    url: "https://api.zecblock.com/v1/shielded-pools/sources?pool=orchard&from=2026-07-28&to=2026-12-22&granularity=month"
  - label: "ZIP 2006: Restricting Transfers into the Orchard Pool"
    url: "https://zips.z.cash/zip-2006"
  - label: "ZIP 318: Orchard to Ironwood migration (draft)"
    url: "https://zips.z.cash/zip-0318"
  - label: "Zodl 3.9.0 release notes: Move to Ironwood"
    url: "https://github.com/zodl-inc/zodl-android/releases/tag/3.9.0-2339"
tags: ["shielded", "network", "privacy"]
related: ["how-much-zec-is-shielded", "shielded-pool-balances-vs-flows", "zcash-transactions-using-ironwood", "zcash-common-amounts-anonymity"]
---

Orchard's balance has fallen 93.6% since Ironwood, Zcash's newest shielded pool, opened on July 28, 2026. It held about 3.66 million ZEC that day and 234,227.01 ZEC at the close of December 22, 2026 UTC.

It wasn't a steady process. 87% of the balance had left by the end of August, very little moved for three months, and December picked up again.

That percentage measures value. It doesn't say how many wallets have moved, because nobody can count shielded wallets from the chain.

## Orchard's balance since Ironwood opened

| Close of day (UTC) | Orchard, ZEC | Ironwood, ZEC |
|---|---|---|
| Jul 27, 2026 | 3,660,356.90 | 0 |
| Jul 28 (Ironwood opens) | 3,542,283.16 | 130,958.99 |
| Aug 31 | 470,512.12 | 3,840,173.43 |
| Sep 30 | 378,875.32 | 4,062,787.58 |
| Oct 31 | 343,005.00 | 4,184,665.99 |
| Nov 30 | 318,577.03 | 4,278,359.50 |
| Dec 22 | 234,227.01 | 4,419,713.09 |

The July and August rows come from `/v1/shielded-pools/history`. From September 30 they come from ZecBlock's `value_pools_daily` dataset, which records the node's balances at the last block of each day and starts on September 28.

Orchard can only go down. Since block 3,428,143 on July 28, no transaction may add value to it. Counting flows up to that block puts its balance at the switch at about 3,661,200 ZEC.

Ironwood also receives ZEC from Sapling, transparent addresses and mining, so its balance isn't a measure of the Orchard migration. Watch Orchard.

## Did it all go to Ironwood?

Nearly. The `sources` endpoint says where ZEC leaving a pool went:

```bash
curl 'https://api.zecblock.com/v1/shielded-pools/sources?pool=orchard&from=2026-07-28&to=2026-12-22&granularity=month'
```

| Destination, Jul 28 to Dec 22 | ZEC | Transactions |
|---|---|---|
| Ironwood | 3,391,300.18 | 27,374 |
| Transparent addresses | 40,809.82 | 5,387 |
| Sapling | 52.96 | 27 |
| Fees | 15.52 | |
| Post-quantum transparent coins | 0.44 | 10 |

98.8% of what left went to Ironwood.

The rows add up to 3,432,178.92 ZEC, about 6,049 more than the fall in the first table. Most of that is ZEC that arrived first: 6,341.99 ZEC entered Orchard on July 28, in the hours before deposits closed, and then left again. The other 293 ZEC comes from the July 27 balance, whose snapshot doesn't line up exactly with midnight.

The same response has a series by month:

| Month | ZEC moved to another pool |
|---|---|
| Jul 28 to 31 | 559,523.24 |
| August | 2,607,135.64 |
| September | 84,122.25 |
| October | 34,116.09 |
| November | 23,712.25 |
| December 1 to 22 | 82,743.67 |

The chain shows that December sped up and doesn't show why. The NU8 network upgrade on December 17 isn't an obvious cause, because most of the drop came before it. Orchard's balance fell from 312,921.11 ZEC on December 1 to 235,676.21 on December 16.

## A few very large transactions did most of the work

For a quick total there is a smaller endpoint:

```bash
curl 'https://api.zecblock.com/v1/migration/summary'
```

On December 23, 2026 it returned the following. Trimmed; the response wraps this in `data`.

```json
{
  "totalTxCount": 27366,
  "totalVolumeZat": "339233796898625",
  "txCount7d": 174,
  "volumeZat7d": "75052002473",
  "firstHeight": 3428144,
  "lastHeight": 3707639
}
```

That is 3,392,337.97 ZEC in 27,366 transactions, slightly different from the table above for three reasons. It runs up to the latest block, it only counts transactions with no transparent side, and it adds up everything that entered Ironwood in those transactions. `sources` splits each transaction's value between the pools it came from.

Those transactions are very uneven. From `/v1/migration/tiers` on the same day:

| Size of the move | Transactions | Share of ZEC moved |
|---|---|---|
| 10,000 ZEC or more | 154 | 48.5% |
| 1,000 to 10,000 | 649 | 42.4% |
| Under 1,000 | 26,563 | 9.1% |

803 transactions carried 91% of the value. That isn't 803 people: one holder can make many moves, and a service can move for thousands of customers at once. So a chart of ZEC moved mostly shows large transactions, and a chart of transaction counts mostly shows small ones.

## Is the ZEC still in Orchard stuck?

No. It can be moved out at any time, to Ironwood or to a transparent address. The rule only blocks new deposits and payments to other people inside Orchard.

Some of the remainder may never move, because keys get lost and some owners don't open their wallet for years. Orchard notes don't show their age or owner, so there is no way to measure how much.

## Is migrating private?

The amount is public. A move from one pool to another has to declare how much left the first and entered the second. No address is shown, but an odd amount such as 1,234.56789 ZEC is easy to recognize later.

ZIP 318, a draft standard for wallets, deals with this by splitting a balance into round pieces of 1, 2 or 5 times a power of ten and sending them at random times with shared expiry heights.

Zodl is one wallet that gives you the choice. Its [3.9.0 release](https://github.com/zodl-inc/zodl-android/releases/tag/3.9.0-2339) added a private option, which splits the balance into smaller transfers sent in the background over time, and an immediate single transfer. The single transfer reveals your total to anyone who can guess the transaction is yours.

## Follow it yourself

[zecblock.com/ironwood](https://zecblock.com/ironwood) has the live tracker with amounts, sizes and wallet support. For your own dashboard, take the daily Orchard balance from `/v1/shielded-pools/history` and the destinations from `sources`. Check `status` and `coverage` in the second one: a day it hasn't covered comes back as null, not zero.
