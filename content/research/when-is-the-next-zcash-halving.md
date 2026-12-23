---
title: "When is the next Zcash halving?"
summary: "At block 6,132,390, expected around November 24, 2028. New ZEC per block will drop from 0.52083333 to 0.26041666, but on the current schedule the miner's part falls by less than half."
reviewed: "2026-12-23"
releaseAt: "2027-01-02"
category: "network"
sources:
  - label: "ZecBlock network page: halving countdown"
    url: "https://zecblock.com/network"
  - label: "ZecBlock calendar"
    url: "https://zecblock.com/calendar"
  - label: "ZIP 218: 25-second Block Target Spacing"
    url: "https://zips.z.cash/zip-0218"
  - label: "ZIP 237: Halving-Preserving Issuance"
    url: "https://zips.z.cash/zip-0237"
  - label: "ZIP 1018: Future Dev and Legal Defense Fund Lockbox"
    url: "https://zips.z.cash/zip-1018"
  - label: "ZecBlock REST API: GET /v1/network/halving"
    url: "https://zecblock.com/docs"
tags: ["network", "halving", "issuance", "mining", "api"]
related: ["zcash-supply-lockboxes-and-nsm-accounting", "zcash-block-time-after-nu7", "why-zcash-miner-transfers-are-not-sales"]
---


The next Zcash halving is at block 6,132,390, expected around November 24, 2028. As of December 23, 2026, at block 3,707,750, there were 2,424,640 blocks to go.

A halving cuts the new ZEC created with each block. This one takes it from 0.52083333 ZEC to 0.26041666 ZEC. It will be Zcash's third, after the ones in November 2020 and November 2024.

## Miners lose less than half

Today the miner gets 80% of each block's new ZEC. The other 20% goes into two lockboxes, which are pots of ZEC set aside by the protocol that nobody can spend until a future upgrade says how.

Both lockbox payments end at the halving. If nothing replaces them, the miner then gets everything, so the miner's part falls from 0.41666668 to 0.26041666 ZEC. That is a drop of 37.5%.

| Goes to | Now (ZEC per block) | Share now | After the halving (ZEC per block) |
|---|---:|---:|---:|
| Miner | 0.41666668 | 80% | 0.26041666 |
| Development fund lockbox | 0.06249999 | 12% | 0 |
| Future Dev and Legal Defense Fund lockbox | 0.04166666 | 8% | 0 |
| Total | 0.52083333 | 100% | 0.26041666 |

The second lockbox is recent. It began with the NU8 upgrade in December 2026 and takes the 8% that used to go to Zcash Community Grants.

## Why block 6,132,390?

Older articles may give a different block, because Zcash changed its block time in the middle of this halving period.

A period was 1,680,000 blocks long when blocks took 75 seconds. The current one started at block 2,726,400. The NU7 upgrade then moved Zcash to 25-second blocks at block 3,543,405. To keep the halving about four years apart, it cut the reward per block to a third and tripled the number of blocks left.

```text
Blocks used before NU7:       3,543,405 - 2,726,400 =   817,005
75-second blocks left:        1,680,000 -   817,005 =   862,995
The same time in 25 s blocks:   862,995 x 3         = 2,588,985
Next halving:                 3,543,405 + 2,588,985 = 6,132,390
```

[ZIP 237](https://zips.z.cash/zip-0237), which sets Zcash's current issuance rules, gives the same block.

## How sure is the date?

The block is fixed by today's rules. The date is an estimate: blocks left, multiplied by 25 seconds. If mining power keeps growing, blocks come slightly early and the date moves closer. If it falls for a long time, the date moves back.

A future upgrade could change the block time or the reward. The countdown follows the schedule our node is running, so it will change when the node adopts a new one.

## Check the countdown

The [network page](https://zecblock.com/network) has a live countdown. For a script:

```bash
curl 'https://api.zecblock.com/v1/network/halving'
```

Trimmed; the response wraps this in `data`:

```json
{
  "currentHeight": 3707750,
  "halvingBlock": 6132390,
  "blocksRemaining": 2424640,
  "eraProgress": 51.89206349206349,
  "estimatedDate": "2028-11-24T07:22:59.375Z",
  "allocationsZat": {
    "current": { "total": 52083333, "miner": 41666668, "deferredLockbox": 6249999, "fdldfLockbox": 4166666 },
    "next": { "total": 26041666, "miner": 26041666, "deferredLockbox": 0, "fdldfLockbox": 0 }
  }
}
```

The answer is cached for up to five minutes. `allocationsZat` holds exact amounts in zatoshis (100,000,000 per ZEC), so use it for calculations.

`eraProgress` is the percentage of time gone, not of blocks. The early blocks of this period took three times as long, so counting blocks would give you 28.8% instead of 51.9%.

If a future reward can't be worked out yet, its field is `null`. Show that as unknown, not as zero.
