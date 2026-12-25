---
title: "NU7, seven weeks on: three times the blocks, 24% more mining power"
summary: "Zcash now makes 3,455 blocks a day, up from 1,147, with new ZEC per day almost unchanged. Mining power is up 23.9%, difficulty is steadier, and five-minute gaps between blocks have disappeared."
reviewed: "2026-12-24"
releaseAt: "2026-12-28"
category: "network"
sources:
  - label: "ZIP 218: 25-second Block Target Spacing"
    url: "https://zips.z.cash/zip-0218"
  - label: "ZIP 259: Deployment of the NU7 Network Upgrade"
    url: "https://zips.z.cash/zip-0259"
  - label: "ZIP 235: Remove 60% of Transaction Fees From Circulation"
    url: "https://zips.z.cash/zip-0235"
  - label: "Block 3,543,405 (NU7 activation)"
    url: "https://zecblock.com/block/3543405"
  - label: "ZecBlock SQL datasets activity_daily, transactions, issuance_daily, supply_daily and blocks (Zift)"
    url: "https://zecblock.com/zift"
  - label: "ZecBlock API: GET /v1/mining/hashrate-history"
    url: "https://api.zecblock.com/v1/mining/hashrate-history?period=90d"
  - label: "ZecBlock API: GET /v1/mining/orphan-rates/daily"
    url: "https://api.zecblock.com/v1/mining/orphan-rates/daily?days=90"
  - label: "ZecBlock API: GET /v1/mining/difficulty-stability"
    url: "https://api.zecblock.com/v1/mining/difficulty-stability"
tags: ["NU7", "block time", "hashrate", "fees", "issuance"]
related: ["zcash-block-time-after-nu7", "zcash-reorgs-per-1000-blocks", "zcash-transaction-fee", "zcash-supply-lockboxes-and-nsm-accounting"]
---

NU7 did what it was built to do. Zcash produces three times as many blocks as it did in October, at almost the same rate of new coins per day. Miners are pointing more computing power at it than before the upgrade, and mining difficulty is steadier.

The upgrade activated at [block 3,543,405](https://zecblock.com/block/3543405) on November 6, 2026, cutting the target time between blocks from 75 seconds to 25. To see what changed, we compared the last 28 full days before it with the latest 28 full days.

| | Oct 9 to Nov 5 | Nov 26 to Dec 23 | Change |
|---|---:|---:|---:|
| Blocks per day | 1,147 | 3,455 | 3.01× |
| Net new ZEC per day | 1,792.86 | 1,798.42 | +0.3% |
| Average hashrate | 30.71 GSol/s | 38.04 GSol/s | +23.9% |
| Half of blocks arrive within | 53 s | 17 s | 3.1× faster |
| 9 in 10 arrive within | 171 s | 57 s | 3.0× faster |
| Orphan rate | 0.63% | 0.56% | no surge |

## The clock and the coins

The average gap between blocks went from 75.3 seconds to 25.0. Long silences went with it. In the earlier period, 596 gaps lasted five minutes or more. In the later one, none did, and the longest was 282 seconds. The [block speed page](https://zecblock.com/network/block-speed) shows the current pace.

Tripling the blocks didn't triple the new coins, because each block now pays a third as much. The reward was 1.5625 ZEC per block and is now about 0.5208.

Supply grew by 50,200 ZEC in the earlier 28 days and by 50,355.62 ZEC in the later 28. The small gain is mostly timing. Blocks ran a little slower than their 75-second target in October, and almost exactly on their 25-second target in December.

There is one new subtraction. Since NU7, [60% of transaction fees](https://zips.z.cash/zip-0235) leave circulation, to be reissued later. In the later period that came to about 29 ZEC, already reflected in the figure above.

## Mining power went up

Network hashrate averaged 38.04 billion solutions per second in the later period, against 30.71 billion before. The two ranges don't overlap: the highest day before was 32.33 billion and the lowest day after was 36.36 billion.

That doesn't mean NU7 attracted the miners. Hashrate also follows the price of ZEC, the cost of power and new machines, and we haven't separated them.

Difficulty is steadier as well. NU7 also widened the number of blocks used to set it, from 17 to 102. In the 13 days before the upgrade, a block's difficulty was usually between 26% below and 34% above the median for the surrounding 24 hours. In the latest 13 days that narrowed to between 10% below and 14% above. Those ranges leave out the most extreme 1% on each side. Steadier difficulty makes block times more predictable for everyone.

## No surge in lost blocks

Faster blocks give miners less time to hear about each other's work, so a larger share could have ended up orphaned. In total that didn't happen. We counted 204 orphans before, or 0.63%, and 548 after, or 0.56%, even though we went from one observer node to ten the day before the upgrade.

Close races alone, where the loser arrived within two seconds of the winner, went from 0.43% to 0.53%. More observers catch more of them, so part of that is our view improving. The [reorgs page](https://zecblock.com/reorgs) lists recent cases.

## What people are using it for

Raw transaction counts for October are misleading, because one automated pattern made up almost a quarter of them. It produced 56,435 transactions of identical size and fee between October 16 and November 5, including 27,242 on October 24 and 25 alone. It stopped on November 20, before our later period starts.

Here is the comparison with and without it:

| Transactions | Oct 9 to Nov 5 | Nov 26 to Dec 23 | Change |
|---|---:|---:|---:|
| All | 229,186 | 155,544 | −32.1% |
| Without the automated pattern | 172,751 | 155,544 | −10.0% |
| Transparent only | 87,886 | 85,814 | −2.4% |

Without the pattern, shielded transactions went from 84,865 to 69,730, or 17.8% fewer. These are counts, not people or value: one wallet can send many transactions, and shielded amounts are hidden. Four weeks each side is also a short sample, and the later weeks run into the holidays.

Fees tell a steadier story. Leaving out the automated pattern, the average fee was about 30,700 zatoshis before and 31,300 after, close to unchanged. Total fees came to 52.98 ZEC and 48.64 ZEC.

There is now far more room for new activity. The network offers three times as many blocks a day, so a payment has three times as many chances to be picked up.

## The verdict so far

NU7 was a big change to a live network, and it went well. The pace is on target, issuance stayed on schedule, difficulty is calmer and orphans didn't surge. The typical gap between blocks is a third of what it was.

That gives Zcash a faster base to build on, and a good record to point to when the next speed-up is discussed.

## Method and coverage

- **Periods:** 28 completed UTC days each. October 9 to November 5 is blocks 3,511,161 to 3,543,288 (32,128 blocks). November 26 to December 23 is blocks 3,611,972 to 3,708,710 (96,739 blocks). The 20 days between them are left out.
- **Other changes:** the later period also contains the NU8 upgrade, which activated on December 17 at block 3,685,000. A before-and-after comparison can't assign a cause.
- **Transactions and fees:** `activity_daily`, excluding miner reward transactions. It covers 96,735 of the 96,739 blocks in the later period and all of the earlier one, with no missing fees. Fees are exact zatoshi sums; 1 ZEC is 100,000,000 zatoshis.
- **Automated pattern:** Ironwood transactions in `transactions` with a fee of 800 zatoshis, a size of 9,166 bytes and two Ironwood actions. The match is on form alone, so it identifies a pattern and not a sender. None fall in the later period. No other automated activity was removed from either period.
- **Issuance:** `net_change` in `supply_daily`, the daily change in total chain supply, including funds in the development lockbox. For the earlier period it matches `issuance_daily`.
- **Hashrate:** `/v1/mining/hashrate-history`, estimated from the work in each day's blocks and averaged over 28 days. GSol/s is billions of solutions per second.
- **Difficulty:** `/v1/mining/difficulty-stability`, October 23 to November 5 and December 11 to 24, 1st to 99th percentile.
- **Orphans:** `/v1/mining/orphan-rates/daily`. Capture of competing blocks began on October 12, and observers went from one to ten on November 5. Blocks that never reached our nodes aren't counted.
