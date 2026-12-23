---
title: "What is Zcash's block time?"
summary: "Zcash aims for a block every 25 seconds, down from 75 before the NU7 upgrade in November 2026. In the week to December 23, 2026 the average was 25.0 seconds and half of all blocks came within 17."
reviewed: "2026-12-23"
releaseAt: "2027-01-06"
category: "network"
sources:
  - label: "ZecBlock block speed"
    url: "https://zecblock.com/network/block-speed"
  - label: "ZIP 218: 25-second Block Target Spacing"
    url: "https://zips.z.cash/zip-0218"
  - label: "ZecBlock REST API: GET /v1/network/block-speed"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock SQL workspace (Zift)"
    url: "https://zecblock.com/zift"
tags: ["network", "nu7", "block time", "mining", "api"]
related: ["how-many-zcash-confirmations-are-needed", "zcash-reorgs-orphans-and-observer-blocks", "when-is-the-next-zcash-halving", "latest-zcash-block"]
---


Zcash aims for one block every 25 seconds. It has done so since NU7, the network upgrade that went live on November 6, 2026. Before that, the target was 75 seconds.

The network is hitting it. In the seven days to December 23, 2026 (17:35 UTC), blocks came 25.0 seconds apart on average, across 24,164 gaps.

| Period | Target | Blocks per day at target |
|---|---:|---:|
| Launch to block 653,599 | 150 s | 576 |
| Block 653,600 to 3,543,404 | 75 s | 1,152 |
| Block 3,543,405 onward | 25 s | 3,456 |

## Before and after NU7

This compares the last week before the upgrade with the most recent week:

| Week | Average | Half of blocks within | 9 in 10 within |
|---|---:|---:|---:|
| Before NU7 (October 30 to November 6, 2026) | 75.4 s | 52 s | 171 s |
| Latest (December 16 to 23, 2026) | 25.0 s | 17 s | 57 s |

Everything shrank by about a factor of three, which is what [the proposal](https://zips.z.cash/zip-0218) set out to do.

## Why did my block take two minutes?

Because mining is a lottery, and every second is a new draw. Blocks don't come on a timer. Many arrive within a few seconds of the last one, and a few take much longer.

Here is how the 24,164 gaps in the latest week were spread:

| Gap | Blocks | Share |
|---|---:|---:|
| Under 6.25 s | 5,254 | 21.74% |
| 6.25 s to under 25 s | 9,694 | 40.12% |
| 25 s to under 50 s | 5,921 | 24.50% |
| 50 s to under 100 s | 2,888 | 11.95% |
| 100 s or more | 407 | 1.68% |

A simple random model predicts that 1.83% of gaps will last 100 seconds or more, close to the 1.68% we measured. That works out to more than fifty such waits a day. The longest gap of the week was 282 seconds, and the chain was fine.

If you are waiting for a block, the time already spent doesn't count. On average, the next one is still 25 seconds away.

## Check the current speed

The [block speed page](https://zecblock.com/network/block-speed) shows daily averages and the spread of gaps. The same data is in the API:

```bash
curl 'https://api.zecblock.com/v1/network/block-speed'
```

Trimmed; the response wraps this in `data`:

```json
{
  "windows": {
    "latest": {
      "fromHeight": 3683587,
      "toHeight": 3707750,
      "intervals": 24164,
      "averageSeconds": 25,
      "medianSeconds": 17,
      "p90Seconds": 57,
      "targetSeconds": 25
    }
  }
}
```

The `latest` window always covers the last seven days, so your numbers will differ. Days marked `"complete": false` are unfinished, so don't compare their block counts with full days.

To get this exact week, use SQL in [Zift](https://zecblock.com/zift), ZecBlock's query workspace. The range starts one block early because the first gap needs a block before it:

```sql
WITH gaps AS (
  SELECT height, timestamp - lag(timestamp) OVER (ORDER BY height) AS gap_s
  FROM blocks
  WHERE height BETWEEN 3683586 AND 3707750
)
SELECT
  count(*) AS intervals,
  round(avg(gap_s)::numeric, 2) AS avg_s,
  max(gap_s) AS max_s,
  count(*) FILTER (WHERE gap_s >= 100) AS long_waits
FROM gaps
WHERE gap_s IS NOT NULL
```

It returns 24,164 gaps, an average of 25.03 seconds, a longest gap of 282 seconds and 407 long waits.

These times come from the clock of whoever mined the block, and clocks can be a few seconds off. Over a week that evens out, but don't read much into a single gap.
