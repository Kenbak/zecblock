---
title: "Does using a common ZEC amount make you anonymous?"
summary: "No. A common amount can still be linked by timing. In one December 2026 week, the most repeated ZEC amount was mostly pairs of deposits and withdrawals minutes apart."
reviewed: "2026-12-23"
releaseAt: "2027-01-06"
category: "privacy"
sources:
  - label: "ZecBlock blend check"
    url: "https://zecblock.com/tools/blend-check"
  - label: "ZecBlock API: common amounts, last 7 days"
    url: "https://api.zecblock.com/v1/privacy/common-amounts?period=7d"
  - label: "ZecBlock API: groups of similar withdrawals"
    url: "https://api.zecblock.com/v1/privacy/batch-risks?period=30d"
  - label: "ZecBlock SQL dataset flows (Zift)"
    url: "https://zecblock.com/zift"
  - label: "ZIP 318: Orchard to Ironwood migration (draft)"
    url: "https://zips.z.cash/zip-0318"
tags: ["privacy", "shielded"]
related: ["zcash-round-trip-amount-linking", "zcash-wallet-fingerprints", "orchard-to-ironwood-migration"]
---

No. A common amount removes one clue, and the others are still there: the time, the addresses, and how often you do it.

The most repeated amount we found shows the problem. In the week of December 16 to 22, 2026 UTC, exactly 0.41651668 ZEC crossed the edge of a shielded pool 128 times, 66 times going in and 62 coming out. Of the 62 withdrawals, 58 followed a deposit of the same amount within five minutes.

## "Common" often means "looks similar when rounded"

ZecBlock's list of popular amounts rounds to 0.01 ZEC:

```bash
curl 'https://api.zecblock.com/v1/privacy/common-amounts?period=7d'
```

It covers the seven days up to the moment you ask. At 17:36 UTC on December 23, 2026, the top of the list was:

| Amount, rounded | Transactions in 7 days |
|---|---|
| 0.42 ZEC | 617 |
| 0.02 ZEC | 535 |
| 0.01 ZEC | 459 |
| 0.03 ZEC | 351 |
| 0.1 ZEC | 287 |
| 6.25 ZEC | 227 |

The chain doesn't round. It records eight decimal places, and anyone comparing amounts will use all of them. Here are three of those groups over the seven full days from December 16 to 22:

| Rounded amount | Records | Different exact amounts | Largest identical group |
|---|---|---|---|
| 0.42 | 547 | 154 | 128 |
| 6.25 | 237 | 231 | 3 |
| 1.00 | 179 | 53 | 50 |

6.25 ZEC looks like a crowd of 237. Almost every one of them has its own exact value, such as 6.25033260, so there is hardly any crowd at all.

Across the whole week, 7,374 of 10,598 public flows of at least 0.01 ZEC, about 70%, had an exact amount that appeared only once.

## Why the busiest amount was easy to follow

A crowd hides you when its members could be swapped for one another. That needs many different people, acting at overlapping times.

The 0.41651668 ZEC group isn't like that. A deposit goes in, the same amount comes out, then nothing for a while, then it happens again. 59 of the 62 withdrawals came directly after a deposit, with no other record of that amount in between. The average gap was 145 seconds and the longest was 312.

We also counted the alternatives. For 56 of the 62 withdrawals, exactly one deposit of that amount had arrived in the previous five minutes. Five had two to choose from, and one had none.

You can test any amount this way. In [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, or through `sql_query` on the MCP server:

```sql
SELECT count(*) AS withdrawals,
  count(*) FILTER (WHERE prev_direction = 'shield') AS directly_after_a_deposit,
  count(*) FILTER (WHERE prev_direction = 'shield'
    AND timestamp - prev_time BETWEEN 0 AND 300) AS within_5_minutes,
  round(avg(timestamp - prev_time)
    FILTER (WHERE prev_direction = 'shield')) AS average_gap,
  max(timestamp - prev_time)
    FILTER (WHERE prev_direction = 'shield') AS longest_gap
FROM (
  SELECT direction, timestamp,
    lag(direction) OVER (ORDER BY timestamp, height, direction DESC) AS prev_direction,
    lag(timestamp) OVER (ORDER BY timestamp, height, direction DESC) AS prev_time
  FROM flows
  WHERE timestamp >= 1797379200 AND timestamp < 1797984000
    AND amount = 41651668
) f
WHERE direction = 'deshield'
```

It returned 62, 59, 58, 145 and 312. The amount is in zatoshis (100,000,000 to 1 ZEC), and `direction DESC` puts a deposit before a withdrawal if both have the same block time.

## A good blend score is not a promise

This includes our own tool. The [blend check](https://zecblock.com/tools/blend-check) counts how often an amount was seen recently:

```bash
curl 'https://api.zecblock.com/v1/privacy/blend-check?amount=0.41651668'
```

On December 23, 2026 it gave 0.41651668 ZEC a score of 95 and the label "Blends well", because 571 flows in 30 days were within 0.0001 ZEC of it. It doesn't look at timing, so it can't see the pairs.

ZecBlock's list of linked deposits and withdrawals missed them too. None of the 718 pairs it published for the seven days to December 23 had this amount. Its model gives less weight to an amount it has seen many times, which is a likely reason. A clean result from either tool means only that one test found nothing.

Use the score to catch a bad amount. Don't use it to approve a plan.

## Many equal withdrawals can stand out too

Splitting a large sum into equal, round pieces sounds careful. If the pieces come out close together, the repetition becomes the pattern.

`/v1/privacy/batch-risks` looks for that. On December 23, 2026 it listed 55 groups from the previous 30 days. The one with the most transactions had 42 withdrawals of about 1 ZEC each, to 42 addresses, in a little over seven hours. Another had 21 withdrawals of about 50 ZEC, 1,050 ZEC in total, inside four and a half hours.

A service paying its customers can look the same, so this doesn't show one person was behind them. But the group is visible, and equal amounts are what made it visible.

## What does help

Stay shielded if you can. A payment inside Ironwood, Zcash's newest shielded pool, has no public amount, so there is nothing to make common.

If you have to cross, separate the two sides in time. A deposit today and a withdrawal in some later week, for an amount set by what you need, leaves less to work with than a perfect amount five minutes later.

Use a new transparent address for the way out. If the same address is on both sides, the amount doesn't matter.

Watch the fee. Sending 1 ZEC out of a pool usually makes the public figure slightly more than 1, such as 1.00003, because the fee leaves the pool too. Two people who both chose "1 ZEC" may not match at all.

Round amounts are useful as one part of a larger design. ZIP 318, the draft standard for moving ZEC from Orchard to Ironwood, uses a small set of them together with random timing and shared expiry heights.
