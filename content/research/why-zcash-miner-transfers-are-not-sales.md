---
title: "Are Zcash miners selling their ZEC?"
summary: "The blockchain can't tell you. Zcash makes miners shield transparent block rewards before spending them, so the trail stops at the first step. What the 90% \"spent\" figure really measures."
reviewed: "2026-12-23"
releaseAt: "2027-01-09"
category: "mining"
sources:
  - label: "ZIP 213: Shielded Coinbase (rules for spending block rewards)"
    url: "https://zips.z.cash/zip-0213"
  - label: "ZecBlock mining page"
    url: "https://zecblock.com/mining"
  - label: "ZecBlock miner rewards by pool"
    url: "https://zecblock.com/zodl"
  - label: "ZecBlock REST API: GET /v1/mining/miner-behavior and /v1/mining/zodl-leaderboard"
    url: "https://zecblock.com/docs"
tags: ["mining", "miners", "shielded", "api"]
related: ["zcash-mining-pool-concentration-vs-operators", "how-to-read-zcash-exchange-netflows", "where-deshielded-zec-goes", "zcash-hidden-amounts-are-not-zero"]
---


Nobody can tell from the blockchain. On Bitcoin you can sometimes watch a miner's coins go to an exchange. On Zcash, coins paid to a miner's transparent address have to be shielded before they can go anywhere else, and that is where the public trail ends.

What we can see is whether the coins have moved. Of the 40,380.23 ZEC paid to miners' transparent addresses between November 23 and December 22, 2026 (UTC), 90.45% had left those addresses by December 23. That number is easy to mistake for selling.

## The first move is always into a shielded pool

A block's reward is paid in its first transaction, called the coinbase. [ZIP 213](https://zips.z.cash/zip-0213) sets out two rules for a reward paid to a transparent address:

- It can't be spent until 100 blocks later, which is about 42 minutes.
- The transaction that spends it can't have any transparent outputs.

The second rule means a miner can't send a fresh reward straight to an exchange's transparent address. It has to go into a shielded pool first. Our data agrees: for every pool in the period, all the rewards that had been spent were spent in shielding transactions.

After that, the amounts and addresses are encrypted. The pool may be paying its miners, saving the coins or selling them later. From outside, all three look the same.

## Some pools sweep right away, others wait

Here is how much of each pool's rewards from the period had moved when we checked:

| Pool | Earned (ZEC) | Moved |
|---|---:|---:|
| Foundry USA | 11,015.24 | 100% |
| ViaBTC | 7,530.18 | 100% |
| F2Pool | 5,858.31 | 100% |
| Luxor | 5,399.08 | 62.32% |
| ViaBTC-Solo | 5,046.52 | 100% |
| AntPool | 2,287.68 | 24.27% |
| 2Miners | 1,806.79 | 100% |
| KuPool | 489.10 | 93.26% |

The table shows how often a pool empties its reward address. AntPool leaving coins in place doesn't show that its miners are holding, and Foundry USA moving everything doesn't show that its miners are selling. A pool also collects rewards for many miners at once, so its habits aren't theirs.

## Who is missing

These figures cover blocks that paid a transparent address: 96,883 of the 103,655 blocks in the period. Pools that take their reward straight into a shielded address, such as Sluicey Pool and ZEC Mining Pool, don't appear, because there is no transparent coin to follow.

## Reading the API

The [mining page](https://zecblock.com/mining) charts reward movement, and there is a [breakdown by pool](https://zecblock.com/zodl). The daily data is here:

```bash
curl 'https://api.zecblock.com/v1/mining/miner-behavior?period=30d'
```

Trimmed; the response wraps this in `data`:

```json
{
  "summary": {
    "totalEarnedZat": "4038023210277",
    "totalSpentZat": "3652432844794",
    "totalHeldZat": "385590365483",
    "overallSellRatio": 0.9045
  },
  "coverage": {
    "firstDate": "2026-11-23",
    "lastDate": "2026-12-22",
    "trackedBlocks": 96883,
    "refreshedAt": "2026-12-23T16:00:39.999Z"
  }
}
```

Read `overallSellRatio` as the share of rewards that have moved. The name is old and stays so existing programs keep working. It is cut off after four decimals, not rounded.

Each row belongs to the day the reward was earned, and the spending is what we have seen since. A coin mined on November 23 and moved on December 20 counts as spent in the November 23 row. Recent days therefore look more "held", because those coins have had less time to move. `refreshedAt` is the time of the oldest row in the answer, so other rows can be newer.

For the split by pool, use `/v1/mining/zodl-leaderboard?period=30d`. Compare `classifiedDays` with `activeDays` before using it: if they differ, spending we haven't sorted yet is included in `otherZat`.
