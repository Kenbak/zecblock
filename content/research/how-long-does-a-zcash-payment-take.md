---
title: "How long does a Zcash payment really take?"
summary: "About half a minute. Between December 18 and 24, 2026, half of Zcash transactions reached a block within 31 seconds of ZecBlock's nodes first seeing them, and 90% within 77 seconds. Shielded payments were as quick as transparent ones."
reviewed: "2026-12-25"
releaseAt: "2026-12-27"
category: "network"
sources:
  - label: "ZecBlock API: GET /v1/mempool/waits"
    url: "https://api.zecblock.com/v1/mempool/waits?days=30"
  - label: "ZecBlock SQL datasets block_timing and blocks (Zift)"
    url: "https://zecblock.com/zift"
  - label: "ZecBlock REST API: GET /v1/transactions/{txid} (confirmationWait)"
    url: "https://zecblock.com/docs"
  - label: "ZIP 218: 25-second Block Target Spacing"
    url: "https://zips.z.cash/zip-0218"
  - label: "ZIP 223 (draft): Reduce Block Target Spacing from 25 to 20 Seconds"
    url: "https://zips.z.cash/zip-0223"
  - label: "ZIP 315 (draft): Best Practices for Wallet Implementations"
    url: "https://zips.z.cash/zip-0315"
  - label: "Zakura changelog (1.8.9: mempool checked every 2 seconds)"
    url: "https://github.com/zakura-core/zakura/blob/main/CHANGELOG.md"
  - label: "Zebra changelog (7.2.0: templates rebuilt on new transactions)"
    url: "https://github.com/ZcashFoundation/zebra/blob/main/CHANGELOG.md"
tags: ["payments", "confirmations", "mempool", "fees"]
related: ["how-many-zcash-confirmations-are-needed", "zcash-20-second-blocks-mainnet-data", "where-is-my-zcash-transaction", "zcash-transaction-fee", "zcash-higher-fee-confirm-faster"]
---

You scan the merchant's code, press send, and the checkout page starts waiting. On Zcash, that wait is now usually about half a minute.

ZecBlock's four nodes timed 34,610 transactions between December 18 and December 24, 2026, from the moment one of them first received the transaction to the moment one first received the block containing it. Half took 31 seconds or less. Nine in ten took 77 seconds or less.

The NU7 upgrade in November made this possible. It cut the target time between blocks [from 75 seconds to 25](https://zips.z.cash/zip-0218), so three blocks now fit in the time the network used to aim for one.

## The wait at the counter

The shop decides how many confirmations it wants. We took a random sample of 2,311 of those transactions and followed each one through its first three. These are measured times, not estimates from the 25-second target.

| Shop asks for | Average | Half within | 9 in 10 within |
|---|---:|---:|---:|
| 1 confirmation | 37 s | 30 s | 1 min 14 s |
| 2 confirmations | 1 min 2 s | 55 s | 1 min 53 s |
| 3 confirmations | 1 min 27 s | 1 min 20 s | 2 min 28 s |

One or two confirmations is a real-world setting. ZIP 218, which introduced 25-second blocks, names the swap service NEAR Intents as one that needs one or two, and says small payments benefit in the same way.

You may also see the number 10. It comes from [ZIP 315](https://zips.z.cash/zip-0315), a draft guide for wallets, and it answers a different question: how long a wallet should hold money received from someone else before letting you spend it again. It doesn't tell a shop when to hand over your order. Our guide to [how many confirmations you need](/research/how-many-zcash-confirmations-are-needed) covers how to choose.

## Privacy costs no extra waiting

Once a payment is on the network, a fully shielded one confirms as quickly as any other:

| Transaction type | Transactions | Half within | 9 in 10 within | In the next block |
|---|---:|---:|---:|---:|
| Fully shielded | 4,844 | 32 s | 76 s | 65.59% |
| Mixed | 11,160 | 31 s | 77 s | 64.81% |
| Transparent | 18,606 | 32 s | 77 s | 64.47% |

Mixed means the transaction has both shielded and transparent parts. Your wallet builds the proof for a shielded payment before sending it, so that step isn't in these numbers.

A higher fee isn't needed either. Transactions paying at least 1,000 zatoshis per action, the current wallet standard, had a median wait of 31 seconds and a 90th percentile of 77. The 510 that paid between 400 and 999 had a median of 34 and the same 90th percentile. The [standard fee](/research/zcash-transaction-fee) does the job.

## Catching the next block is a matter of timing

Nearly two in three transactions, 64.74%, were in the very next block. Within two blocks it was 88.36%.

Why not all of them? Before searching for a block, a miner assembles a template: a list of the transactions that will go in it. The miner works on that list until a block is found or a newer list replaces it. If your payment arrives after the list was made, it rides in the following block. And because blocks turn up at random, one often lands just seconds after you press send.

You can see this in the sample. The more time a payment had before the next block arrived, the more likely it was to be in it:

| Time between the payment and the next block | Transactions | Made that block |
|---|---:|---:|
| Under 5 s | 424 | 25.5% |
| 5 to 10 s | 360 | 48.3% |
| 10 to 20 s | 507 | 60.0% |
| 20 to 30 s | 330 | 76.7% |
| 30 to 60 s | 492 | 93.1% |
| 60 s or more | 198 | 100% |

That is what timing looks like. The queue was short throughout: only 8 of the 34,610 transactions arrived when 50 or more others were waiting.

It is also improving. Zakura 1.8.9, released on November 16, checks for new transactions every 2 seconds for miners who keep a request open, down from 5. Zebra 7.2.0, released on December 1, rebuilds its template when a new transaction arrives, at most once a second. The rest depends on how often mining pools pass fresh lists to their machines.

Shorter blocks help too, since a missed block costs less when the next one is closer. [ZIP 223](https://zips.z.cash/zip-0223), a draft by Dev Ojha and Evan Forbes, would move Zcash to 20-second blocks and cut the expected wait for a first confirmation by 20%. We look at the [mainnet data behind that idea](/research/zcash-20-second-blocks-mainnet-data) separately.

## What this means at checkout

As a customer, pay the standard fee and give it a minute or two. In our sample, 83.7% had a first confirmation within 60 seconds. If yours takes longer, [look it up](/research/where-is-my-zcash-transaction) before sending again.

As a merchant, you control most of the wait. For everyday amounts, one confirmation makes "usually about 30 seconds" an honest thing to put on the screen. For something expensive, waiting for a few more blocks is cheap insurance, and three still take under a minute and a half on average.

## Method and coverage

- **Waits to the first block:** `/v1/mempool/waits`, read on December 24, 2026 at 15:45 UTC. Recording began on December 18 at 13:26 UTC, so the 30-day request returns just over six days of data. The last day is partial.
- **What the clock measures:** first receipt of the transaction by any of ZecBlock's four nodes, to first receipt of its block by any of them. It excludes the time your wallet needs to build and send the payment, and the time the merchant's software needs to notice it.
- **Coverage:** 21,090 of 21,098 blocks were covered. In those blocks, 96 transactions were never seen before their block arrived, so they have no wait and are left out. Transactions that were never mined have no wait either.
- **The sample:** 2,500 transactions drawn at random from the 33,063 in blocks 3,687,975 to 3,708,710 (December 18 to 23, UTC), excluding coinbase transactions. Of these, 2,311 had a measured wait. Most of the rest came before recording began. For 2 and 3 confirmations we added the time from ZecBlock's receipt of that block to its receipt of the 1st or 2nd block after it, from `block_timing`. The sample's first-block percentiles are within three seconds of the full set.
- **Time to the next block:** worked out from the same sample and `block_timing`. Waits are recorded in whole seconds, so a transaction near the edge of a row could belong to the one beside it.
- **All transactions, not only purchases:** the data includes exchange, mining pool and wallet housekeeping transfers.
- **Conditions:** the network had room to spare on these days, so the figures don't show how waits behave in a backlog.
