---
title: "Does paying a higher Zcash fee make a transaction confirm faster?"
summary: "Not measurably right now. In just over five days in December 2026, transactions paying under 5,000 zatoshis per action waited a median 31 seconds, and those paying more waited 32."
reviewed: "2026-12-23"
releaseAt: "2027-01-27"
category: "network"
sources:
  - label: "ZecBlock API: GET /v1/mempool/waits"
    url: "https://api.zecblock.com/v1/mempool/waits?days=7"
  - label: "ZecBlock mempool"
    url: "https://zecblock.com/mempool"
  - label: "ZIP 317: Proportional Transfer Fee Mechanism"
    url: "https://zips.z.cash/zip-0317"
  - label: "ZIP 2009: marginal fee of 1,000 zatoshis"
    url: "https://zips.z.cash/zip-2009"
tags: ["network", "fees", "mempool"]
related: ["zcash-reorgs-per-1000-blocks", "how-many-zcash-nodes", "zatoshi-float-parsing-bugs"]
---

Not measurably, as of December 23, 2026. Transactions that paid 5,000 zatoshis or more per action waited a median of 32 seconds for their block. Transactions that paid between 400 and 4,999 waited 31. The standard fee of 1,000 zatoshis per action, 0.00002 ZEC for a simple payment, is enough.

## Fee compared with waiting time

ZecBlock's own nodes record when they first see a transaction in the mempool, the waiting area for unconfirmed transactions, and when they first receive the block that contains it. The difference is the wait. These figures cover December 18, 13:26 UTC, when recording began, to December 23, 17:36 UTC.

| Fee per logical action | Transactions | Median wait | 90th percentile | Mined in the next block |
|---|---|---|---|---|
| 400 to 4,999 zatoshis | 11,428 | 31 s | 78 s | 64.72% |
| 5,000 zatoshis or more | 16,984 | 32 s | 77 s | 64.88% |

Higher fees bought no measurable advantage. The gap in next-block inclusion is 0.16 percentage points, and the median points the other way.

A logical action is roughly one input or output of a transaction, and fees are counted per action. Another 339 transactions had an unknown number of actions, so they fit neither row, and one paid less than 400.

## Does paying less than the standard slow it down?

Among transactions that were mined, only slightly if at all. The 432 that paid 400 to 999 zatoshis per action waited a median of 33 seconds, and 62.50% made the next block. The 27,980 that paid 1,000 or more waited 31 seconds, and 64.85% made it. With only 432 transactions in the lower group, a gap that small can be chance.

The larger risk below the standard is not being mined at all. Nodes running Zakura accept 400 zatoshis per action with a minimum of 800 in total, but not every node runs Zakura, so a lower fee can fail to spread to parts of the network. A transaction that never gets mined has no wait, so it is missing from these figures.

## Why a bigger fee does not help

Blocks are nowhere near full. Between December 18 and 22, 2026 (UTC), Zcash produced 17,266 blocks. Of those, 8,481 contained only the coinbase transaction, the one that pays the miner. The average block was 10,590 bytes and the largest was 396,341 bytes.

Yet about a third of transactions still miss the next block. Fee level doesn't explain it, since both groups miss at the same rate. Even among transactions that arrived when the mempool was empty, 27.51% missed the next block.

The rest of the wait is timing. Blocks are targeted every 25 seconds, but the real gaps vary a lot, which is why the 90th percentile is more than twice the median.

## What fee should you pay?

Pay the wallet standard: 1,000 zatoshis per logical action, with a minimum of two actions, so 2,000 zatoshis (0.00002 ZEC) for a simple payment. [ZIP 2009](https://zips.z.cash/zip-2009) lowered it from 5,000 at block 3,590,000, reached on November 19, 2026.

It is also the better choice for privacy. An unusual fee can set your transaction apart from others.

Fees could matter again if blocks fill up. The recommended rules for building blocks give transactions that pay more than the standard a better chance of selection, up to 10 times the standard fee. Past that cap, extra fee adds nothing to the odds. Miners are free to use different rules.

## Check the current numbers

The [mempool page](https://zecblock.com/mempool) shows what is waiting now. The measured history is on the API, with no key needed:

```bash
curl -s 'https://api.zecblock.com/v1/mempool/waits?days=7' \
  | jq '.data.totals.byFeePerAction
        | {from400To4999PerAction, atLeast5000PerAction}
        | map_values({transactions, median: .waitSeconds.median,
                      p90: .waitSeconds.p90, nextBlock: .nextBlock.pct})'
```

Trimmed; the response wraps this in `data`:

```json
{
  "from400To4999PerAction": {
    "transactions": 11428,
    "median": 31,
    "p90": 78,
    "nextBlock": 64.72
  },
  "atLeast5000PerAction": {
    "transactions": 16984,
    "median": 32,
    "p90": 77,
    "nextBlock": 64.88
  }
}
```

The split at 1,000 zatoshis is in `byFeePerActionZip2009` in the same response.

## Limits of this measurement

The record is short. It held five complete days on December 23, and the API sets `ready` to `false` until it has seven. A quiet week also says nothing about a congested one.

The clock starts when a ZecBlock node received the transaction, which can be later than when the wallet sent it. Another 96 transactions reached us only inside their block, so they have no wait.
