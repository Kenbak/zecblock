---
title: "Did faster blocks cause more Zcash reorgs?"
summary: "There are more per day, about 6.4 against 3.7 before NU7, because there are three times as many blocks. Per 1,000 blocks, the data does not show that faster blocks changed the risk."
reviewed: "2026-12-23"
releaseAt: "2027-01-25"
category: "mining"
sources:
  - label: "ZecBlock reorgs"
    url: "https://zecblock.com/reorgs"
  - label: "ZecBlock SQL datasets reorgs and blocks (Zift)"
    url: "https://zecblock.com/zift"
  - label: "ZecBlock API: GET /v1/mining/orphan-rates"
    url: "https://api.zecblock.com/v1/mining/orphan-rates"
  - label: "ZecBlock API: GET /v1/mining/orphan-rates/daily"
    url: "https://api.zecblock.com/v1/mining/orphan-rates/daily"
  - label: "Block 3,543,405 (NU7 activation)"
    url: "https://zecblock.com/block/3543405"
tags: ["network", "mining", "sql"]
related: ["zcash-anchor-root-debugging", "zcash-higher-fee-confirm-faster", "how-many-zcash-nodes"]
---

Zcash has more reorgs per day since blocks got faster, but no clear change per block. ZecBlock logged about 3.7 reorgs a day before the NU7 upgrade and 6.4 after. Per 1,000 blocks the rate was 3.2 before and 1.8 after, but it swung between 1.6 and 6.0 from month to month before NU7, so the data doesn't show that faster blocks changed the per-block risk.

A reorg is when nodes drop a block they had accepted because a competing chain won. NU7 activated at [block 3,543,405](https://zecblock.com/block/3543405) on November 6, 2026 and cut the target time between blocks from 75 seconds to 25.

There is a good reason to ask. If news of a block takes as long to travel as before, shorter intervals should leave more room for two miners to find a block at the same time, and the risk per block should go up.

## Reorgs per 1,000 blocks by month

| Month (2026, UTC) | Blocks | Reorgs | Per day | Per 1,000 blocks |
|---|---|---|---|---|
| July (from the 17th) | 17,209 | 19 | 1.3 | 1.10 |
| August | 35,531 | 58 | 1.9 | 1.63 |
| September | 34,405 | 205 | 6.8 | 5.96 |
| October | 35,551 | 126 | 4.1 | 3.54 |
| November (NU7 on the 6th) | 91,697 | 182 | 6.1 | 1.98 |
| December (to the 22nd) | 75,997 | 125 | 5.7 | 1.64 |

September and October stand out, and both came before NU7. September had more reorgs per day than any month since. We don't have an explanation we can prove.

They decide what a before-and-after comparison says. From July 17 there were 416 reorgs in 128,554 blocks before NU7, or 3.24 per 1,000. Up to December 22 there were 299 in 161,836 after it, or 1.85 per 1,000. That looks as if faster blocks made reorgs rarer. Compare only August with December, and the rate is the same.

## Orphan rates point slightly the other way

An orphaned block is one that lost its race, whether or not our main node ever followed it. ZecBlock runs observers in several places to catch them, and the API compares the periods before and after NU7:

```bash
curl -s 'https://api.zecblock.com/v1/mining/orphan-rates' \
  | jq -c '.data.nu7 | (.before, .since)
           | {period, canonicalBlocks, orphanedBlocks, rate, raceRate}'
```

Trimmed; the response wraps this in `data`:

```json
{"period":"pre-nu7","canonicalBlocks":28113,"orphanedBlocks":187,"rate":0.006607773851590106,"raceRate":0.004356141096472589}
{"period":"nu7","canonicalBlocks":164346,"orphanedBlocks":1139,"rate":0.006882799045230686,"raceRate":0.006017866107015199}
```

That is 6.6 orphans per 1,000 blocks before NU7 and 6.9 since. Counting only close races, and leaving out losing blocks that arrived late, it went from 4.4 to 6.0.

This isn't a clean comparison either. ZecBlock went from one observer to ten on November 5, the day before NU7, and more observers catch more losing blocks. The "before" period is also short, because recording began on October 12. A real rise in the per-block risk is possible, and this data can't separate it from the better coverage.

## How deep were the reorgs?

Of the 718 reorgs logged between July 16 and December 23, 2026, 717 replaced one block. One replaced two. None went deeper.

A one-block reorg is the ordinary result of two miners finding a block at nearly the same moment. Nodes that saw one first switch when the other gets a block built on top of it. Transactions in the losing block are usually in the winning one too, or go back to waiting for a block.

For someone accepting payments, depth matters more than frequency. No reorg in these five months touched a transaction with three or more confirmations.

## Run the query yourself

The data is in the `reorgs` and `blocks` datasets, in [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, or through the `sql_query` tool on its MCP server. Count reorgs by month:

```sql
SELECT date_trunc('month', to_timestamp(detected_at)) AS month,
  count(*) AS reorgs
FROM reorgs
WHERE fork_height BETWEEN 3414851 AND 3705240
GROUP BY 1
ORDER BY 1
```

Then count canonical blocks over the same heights:

```sql
SELECT date_trunc('month', to_timestamp(timestamp)) AS month,
  count(*) AS blocks
FROM blocks
WHERE height BETWEEN 3414851 AND 3705240
GROUP BY 1
ORDER BY 1
```

Those heights run from the first block of July 17 to the last block of December 22. Divide the first result by the second and multiply by 1,000. To split at NU7, add `count(*) FILTER (WHERE fork_height < 3543405)` to the first query and the same filter on `height` to the second. For the depths:

```sql
SELECT count(*) AS reorgs, max(depth) AS deepest,
  count(*) FILTER (WHERE depth = 1) AS one_block
FROM reorgs
```

`detected_at` is when ZecBlock noticed the reorg, while a block's `timestamp` is set by its miner. An event close to midnight on the last day of a month can land on either side.

## Which number should you use?

To ask how often miners lose a block, use the orphan rate. In the 30 days to December 23, 2026 it was 0.57%, or 599 orphaned blocks. To ask how often a node like ours had to rewind, use reorgs. There were 184 from November 23 to December 22.

Both are lower bounds. The reorg log is one indexer's view and starts in mid-July 2026. How often one node sees a reorg depends on its connections and software, so a change on our side could move the count without any change in the network. The [reorgs page](https://zecblock.com/reorgs) lists recent events with both competing blocks.
