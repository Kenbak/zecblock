---
title: "How often does Zcash have orphaned blocks and reorgs?"
summary: "About one block in 175 loses out to a competitor: 599 orphaned blocks in the 30 days to December 23, 2026, or 0.57%. The deepest reorg we have recorded replaced two blocks."
reviewed: "2026-12-23"
releaseAt: "2027-01-17"
category: "mining"
sources:
  - label: "ZecBlock forks and reorgs"
    url: "https://zecblock.com/reorgs"
  - label: "ZecBlock orphan rates by pool"
    url: "https://zecblock.com/mining/orphans"
  - label: "ZecBlock REST API: GET /v1/mining/orphan-rates, /v1/uncles and /v1/uncles/observed"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock SQL workspace (Zift)"
    url: "https://zecblock.com/zift"
tags: ["network", "reorgs", "orphans", "mining", "api"]
related: ["zcash-reorgs-per-1000-blocks", "zcash-block-time-after-nu7", "how-many-zcash-confirmations-are-needed", "zcash-mining-pool-concentration-vs-operators"]
---


About one Zcash block in 175 is orphaned. In the 30 days to December 23, 2026 (17:37 UTC), 599 blocks lost to a competitor while 103,606 made it into the chain. That is an orphan rate of 0.57%.

An orphan happens when two miners find a block at the same height. The network keeps one, and the other earns nothing. If your node had already accepted the loser, it has to swap it for the winner, and that swap is a reorg.

Reorgs on Zcash have been shallow. Since July 16, 2026, our indexer has recorded 718, and only one of them, in August, replaced more than a single block. It replaced two.

## A tenth of a second can decide it

At [block 3,705,722](https://zecblock.com/block/3705722), Sluicey Pool and Foundry USA both had a block. ZecBlock first recorded Sluicey Pool's at 03:20:21.304 UTC on December 23, 2026, and Foundry USA's 120 milliseconds later. All ten of our observer nodes received the losing block. Sluicey Pool's stayed in the chain.

Those are the times the blocks first reached one of our nodes, not the times they were found.

## Races and late blocks

Not every orphan was a close call, so we split them into two groups:

- Race: at one of our nodes at least, the losing block arrived no more than two seconds after the winner, or the winner never arrived there. Blocks our own indexer accepted and then dropped count here too.
- Late: the losing block arrived more than two seconds behind everywhere. That often means a pool was still working from an old block.

We only compare times recorded by the same node, so differences between clocks don't matter.

| Period to December 23, 2026 | Blocks in the chain | Races | Late | Orphan rate | Race rate |
|---|---:|---:|---:|---:|---:|
| 24 hours | 3,418 | 21 | 0 | 0.61% | 0.61% |
| 7 days | 24,159 | 128 | 3 | 0.54% | 0.53% |
| 30 days | 103,606 | 556 | 43 | 0.57% | 0.53% |

```text
orphan rate = (races + late) / (blocks in the chain + races + late)
race rate   = races / (blocks in the chain + races)
```

A block that lost before reaching any of our nodes can't be counted, so the true rate is at least this high.

## Why ZecBlock shows several totals

You will see different orphan counts on different pages, because they answer different questions.

The reorg archive counts blocks our own indexer accepted and then dropped. It held 665 on December 23, 2026. You can list them with `/v1/uncles`.

The observer list counts competing blocks our indexer never accepted, because it already had the winner. Our observer nodes saw them anyway. It held 983, going back to October 12, 2026, and you can list them with `/v1/uncles/observed`. No block is in both lists.

The orphan rate combines the two for a set period. Use it to compare pools or dates.

There are also more reorgs (718) than archived blocks (665). For 54 of the reorgs, no dropped block is stored, so count the `reorgs` table when you want reorgs and the archive when you want blocks.

## Get the numbers

The [reorgs page](https://zecblock.com/reorgs) lists recent cases, and [orphan rates](https://zecblock.com/mining/orphans) are broken down by pool. For the rates:

```bash
curl 'https://api.zecblock.com/v1/mining/orphan-rates'
```

Trimmed; the response wraps this in `data`, and `periods` also has 24 hours and 7 days:

```json
{
  "raceWindowSeconds": 2,
  "periods": [
    {
      "period": "30d",
      "canonicalBlocks": 103606,
      "orphanedBlocks": 599,
      "raceOrphanedBlocks": 556,
      "lateOrphanedBlocks": 43,
      "rate": 0.005748284631255698,
      "raceRate": 0.005337839135193256
    }
  ]
}
```

The all-time counters are at `/v1/uncles/stats`. There, `observerOnlyOrphanedBlocks` is `null` if the observer data can't be read, so don't show it as zero.

In [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, you can count the reorgs directly:

```sql
SELECT
  count(*) AS reorgs,
  count(*) FILTER (WHERE orphans = 0) AS without_archived_block,
  max(depth) AS deepest
FROM reorgs
```

A second reorg can bring a dropped block back. The `orphaned_blocks` table marks those with `canonical_now`, so leave them out when you count orphans. None of the 665 was marked when we checked.

If you compare periods before and after November 6, 2026, use a rate and not a count per day. Zcash has made three times as many blocks a day since then, so daily counts rise even when nothing else changes. We also went from one observer node to ten the day before, which lets us catch more orphans.
