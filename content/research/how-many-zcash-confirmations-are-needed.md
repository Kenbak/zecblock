---
title: "How many Zcash confirmations do I need, and how long do they take?"
summary: "Zcash has no fixed number. Wallets are advised to wait for 10 confirmations on money from someone else, about 4 minutes at 25-second blocks, and each exchange sets its own rule."
reviewed: "2026-12-23"
releaseAt: "2026-12-26"
category: "network"
sources:
  - label: "ZIP 315: Best Practices for Wallet Implementations"
    url: "https://zips.z.cash/zip-0315"
  - label: "ZecBlock block time simulator"
    url: "https://zecblock.com/tools/block-time-simulator"
  - label: "ZecBlock block speed"
    url: "https://zecblock.com/network/block-speed"
  - label: "ZecBlock forks and reorgs"
    url: "https://zecblock.com/reorgs"
  - label: "ZecBlock REST API: transactions and reorg statistics"
    url: "https://zecblock.com/docs"
tags: ["network", "confirmations", "block time", "wallets", "api"]
related: ["zcash-block-time-after-nu7", "zcash-reorgs-orphans-and-observer-blocks", "zcash-higher-fee-confirm-faster", "where-is-my-zcash-transaction"]
---


Zcash doesn't set a number. Whoever receives the money decides how many blocks to wait for. For wallets, the usual recommendation is 10 confirmations on a payment from someone else, which takes about 4 minutes on average. An exchange can ask for more or fewer.

## Your wallet and your exchange can want different numbers

[ZIP 315](https://zips.z.cash/zip-0315), the best-practice document for Zcash wallets, recommends 10 confirmations before you can spend money that came from outside the wallet. For change from your own transactions it recommends 3, because you have no reason to cheat yourself.

Exchanges don't follow that document. Each one picks its own deposit rule, and it can change without notice, so check the deposit page of the exchange you are sending to.

If you sell something small in person, one confirmation may be enough for you. If you are releasing something expensive that you can't get back, wait longer.

## How long each number takes

A new Zcash block is due every 25 seconds, but blocks arrive at random. These waits come from a model that assumes steady mining and a transaction that gets into the very next block.

| Confirmations | Average wait | Half the time, within | 9 times in 10, within |
|---:|---:|---:|---:|
| 1 | 25 s | 17 s | 58 s |
| 2 | 50 s | 42 s | 1 min 37 s |
| 3 | 1 min 15 s | 1 min 7 s | 2 min 13 s |
| 6 | 2 min 30 s | 2 min 22 s | 3 min 52 s |
| 10 | 4 min 10 s | 4 min 2 s | 5 min 55 s |
| 20 | 8 min 20 s | 8 min 12 s | 10 min 48 s |

You can try other depths in the [block time simulator](https://zecblock.com/tools/block-time-simulator). Its 2, 3, 4 and 6 block options, sorted by payment size, are examples from a community discussion rather than a standard.

A shielded wallet may show the payment a little later than this, because it has to download and scan each block before it can see your money.

## Check how many confirmations a transaction has

Paste the transaction ID into the search box on [ZecBlock](https://zecblock.com). The transaction page shows its confirmations.

The count includes the block the transaction is in:

```text
confirmations = latest block height - transaction block height + 1
```

From a script, the API does the subtraction for you:

```bash
curl 'https://api.zecblock.com/v1/transactions/65d6fb6181cbc78ea647f014bb2a9123c97fa5e8dd9ca54a610178177a97722a'
```

Trimmed; the response wraps this in `data`:

```json
{
  "blockHeight": "3698765",
  "confirmations": 8995,
  "isCanonical": true,
  "status": "confirmed"
}
```

A transaction that is still waiting to be mined has no confirmations, and this request returns a 404 until it is in a block. The transaction page on the website shows waiting transactions too.

## What are you waiting for?

You are waiting for the block to become hard to replace. Two miners sometimes find a block at the same height, and the network keeps only one. A transaction in the losing block usually goes back in the queue and is mined again.

These replacements have been shallow. As of December 23, 2026, ZecBlock's indexer had recorded 718 of them since July 17, 2026. All but one replaced a single block, and the deepest replaced two.

That record describes ordinary mining. A deliberate attack by someone with a lot of mining power could go deeper, which is why large payments deserve more patience than the record alone suggests.

Ten confirmations also represent less mining time than they did when blocks took 75 seconds. If your own rule was written in minutes rather than blocks, recalculate it.
