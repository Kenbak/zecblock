---
title: "Zcash is ready for 20-second blocks: the evidence from mainnet"
summary: "NU7 made Zcash blocks three times faster, and the orphan rate came out slightly lower: 0.56%, against 0.63% before. Going from 25 seconds to 20 is a much smaller step, and mainnet backs it."
reviewed: "2026-12-24"
releaseAt: "2026-12-26"
category: "network"
sources:
  - label: "ZIP 223: Reduce Block Target Spacing from 25 to 20 Seconds (draft)"
    url: "https://zips.z.cash/zip-0223"
  - label: "ZecBlock: NU7.1 Poll results"
    url: "https://zecblock.com/governance/290ce255ee4c4d63457a55b3e72e07c579e44b6e578438a01c3eaad5c158991e"
  - label: "ZecBlock API: GET /v1/mining/polls/nu7-1"
    url: "https://api.zecblock.com/v1/mining/polls/nu7-1"
  - label: "ZecBlock API: GET /v1/mining/orphan-rates/daily"
    url: "https://api.zecblock.com/v1/mining/orphan-rates/daily?days=90"
  - label: "ZecBlock API: GET /v1/mempool/waits"
    url: "https://api.zecblock.com/v1/mempool/waits?days=30"
  - label: "ZecBlock API: GET /v1/mining/observation-lag"
    url: "https://api.zecblock.com/v1/mining/observation-lag"
  - label: "ZecBlock SQL dataset blocks (Zift)"
    url: "https://zecblock.com/zift"
tags: ["block time", "orphans", "confirmations", "ZIP 223"]
related: ["zcash-block-time-after-nu7", "zcash-reorgs-per-1000-blocks", "zcash-reorgs-orphans-and-observer-blocks", "how-many-zcash-confirmations-are-needed"]
---

Zcash has already passed a harder test than the one it is considering now. On November 6, 2026, the NU7 upgrade cut the target time between blocks from 75 seconds to 25. Blocks came three times faster, and the share of them lost to competing blocks came out slightly lower: 0.56%, against 0.63% before.

That happened while we were watching far more closely, with ten observer nodes instead of one.

[ZIP 223](https://zips.z.cash/zip-0223) proposes the next step, from 25 seconds to 20. It is a draft, with no activation height yet. We support it, and mainnet gives good reasons to.

## Three times the blocks, no jump in orphans

An orphan is a valid block that loses to another at the same height. News of a block takes time to travel, so in the simplest theory, cutting the spacing to a third roughly triples the orphan rate. From 0.63%, that would be about 1.9%. Here is what we recorded:

| Period (UTC days) | Target | Blocks in the chain | Orphaned | Orphan rate |
|---|---:|---:|---:|---:|
| Oct 9 to Nov 5 | 75 s | 32,128 | 204 | 0.63% |
| Nov 26 to Dec 23 | 25 s | 96,739 | 548 | 0.56% |

Close races, where the loser arrived within two seconds of the winner, went from 0.43% to 0.53% by our count. More observers catch more of those races, so some of that increase is our own view improving. Even taken at face value, it is nowhere near a tripling.

The network also settled quickly. With the ten observers in place, the orphan rate was 0.90% in the first full week after NU7, 0.68% in the third and 0.57% by the fifth. It has stayed close to that since.

## Faster payments

Zcash's block times follow the textbook random model closely. It predicts that 9.07% of gaps at 25 seconds will last a minute or more. From November 26 to December 23, 8,777 of 96,739 did, which is also 9.07%.

So we can use the same model to look ahead. These are projections, not measurements:

| Model | 25 s | 20 s |
|---|---:|---:|
| Blocks per day | 3,456 | 4,320 |
| Half of gaps end within | 17 s | 14 s |
| 9 in 10 end within | 58 s | 46 s |
| Gaps of a minute or more | 9.1% | 5.0% |

Long gaps improve the most. Waits of a minute or more between blocks would become almost half as common.

Payments are already quick. Our nodes timed 34,610 transactions between December 18 and 24, and half were in a block within 31 seconds. Nine in ten were in within 77, and 64.7% made the very next block.

A transaction can miss the next block if miners assembled it a little earlier. Adding a fixed delay of 10.9 seconds to the model reproduces that 64.7%. With the same delay, 20-second blocks would cut the average wait from 35.9 seconds to 30.9. That is five seconds off every payment, on average, with nothing for the user to do.

## A small cost, and broad support

Suppose lost races rise in proportion to block frequency, as the simple theory says. Then today's 0.53% becomes about 0.66%, or roughly 29 lost blocks a day instead of 18. The same theory overestimated the effect of NU7, so treat that as an illustration rather than a forecast.

Support for the change is broad. In the [NU7.1 poll](https://zecblock.com/governance/290ce255ee4c4d63457a55b3e72e07c579e44b6e578438a01c3eaad5c158991e), which closed on December 1, the question began "Assuming it can be done safely in a network upgrade". Coinholders backed 20-second blocks with 98.5% of the ZEC voted: 2,267,820 ZEC for, 32,769 against and 1,473 abstaining. All five community panels were in favor too.

Miners have mostly not spoken yet: 29,901 of 38,451 blocks carried no ballot. Of the rest, 8,548 opposed the change and 2 supported it, and one pool, Foundry USA, mined 8,548 of those 8,550. The poll was advisory.

## Room to grow

Today's traffic leaves plenty of headroom. The average block from November 26 to December 23 was 14,312 bytes, against a limit of 2 MB.

ZIP 223 is careful with that headroom. It lowers the shielded limits per block in step with the spacing, so the maximum shielded load per second stays the same and light wallets have no more shielded data to scan. Mainnet blocks are rarely full, so testing at the 2 MB limit belongs on test networks. The authors have published their own runs in the ZIP, along with relay work under way in Zakura.

Zcash took a threefold speed-up and kept its orphan rate in check. Going from 25 seconds to 20 makes blocks 25% more frequent, a far smaller change. The mainnet evidence backs that step, and we would like to see ZIP 223 adopted.

## Method and coverage

- **Periods:** 28 completed UTC days each. October 9 to November 5 is blocks 3,511,161 to 3,543,288. November 26 to December 23 is blocks 3,611,972 to 3,708,710. Both fall entirely on one side of NU7, at block 3,543,405.
- **Orphans:** `/v1/mining/orphan-rates/daily`, by block-header day. Rate is orphaned ÷ (in the chain + orphaned). Blocks that never reached our nodes can't be counted, so these are lower bounds. Capture of competing blocks beyond our main node began on October 12, and observers went from one to ten on November 5.
- **Gaps and sizes:** the `blocks` dataset. Miners set the header times.
- **Waits:** `/v1/mempool/waits`, from December 18, 13:26 UTC to December 24, 15:45 UTC. It covers 21,090 of 21,098 blocks and runs from first receipt of a transaction at our nodes to first receipt of its block. Recording began on December 18, so this is a short record.
- **Propagation:** not measured here. The median block reached us 10.3 seconds after its header time in the 30 days to December 24, but pools set that time before the block is solved, so it mixes mining, clock error and travel.
- **Model:** independent random arrivals at a constant rate. The transaction version adds one fixed delay of 10.9 seconds, fitted to the 64.7% next-block share. The orphan projection assumes a fixed vulnerable time per block.
- **Pool names:** ZecBlock's attribution from payout addresses and coinbase tags.
