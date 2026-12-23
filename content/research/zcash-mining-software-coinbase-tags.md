---
title: "What node software do Zcash miners run?"
summary: "Between November 23 and December 22, 2026, 78.02% of Zcash blocks carried a Zakura tag and 16.86% a Zebra tag. The tags are self-reported, and nearly all the untagged blocks come from two names."
reviewed: "2026-12-23"
releaseAt: "2027-01-23"
category: "mining"
sources:
  - label: "ZecBlock mining concentration and software"
    url: "https://zecblock.com/mining/concentration"
  - label: "ZecBlock blocks with a Zakura tag"
    url: "https://zecblock.com/blocks?software=zakura"
  - label: "ZecBlock REST API: GET /v1/mining/software and /v1/blocks"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock SQL workspace (Zift)"
    url: "https://zecblock.com/zift"
tags: ["mining", "software", "zakura", "zebra", "api"]
related: ["zcash-mining-pool-concentration-vs-operators", "how-many-zcash-nodes", "zcash-reorgs-orphans-and-observer-blocks"]
---


Mostly Zakura, going by what they write in their blocks. Between November 23 and December 22, 2026 (UTC), 78.02% of Zcash blocks carried a Zakura tag and 16.86% carried a Zebra tag. The other 5.12% had no software tag.

Zakura and Zebra are two programs for running a Zcash node. By default, each leaves a small mark in the blocks it helps create. A miner can remove that mark or copy someone else's, so treat this as what miners say they run.

| Tag | Blocks | Share |
|---|---:|---:|
| Zakura | 80,875 | 78.02% |
| Zebra | 17,475 | 16.86% |
| No software tag | 5,305 | 5.12% |
| zcashd | 0 | 0% |
| Total | 103,655 | 100% |

## Which pools use which tag

Most pools stick to one tag. Over the same 30 days:

| Pool | Zakura | Zebra | No tag |
|---|---:|---:|---:|
| Foundry USA | 22,582 | 3,841 | 0 |
| ViaBTC | 18,068 | 0 | 0 |
| F2Pool | 14,054 | 0 | 0 |
| Luxor | 12,908 | 41 | 0 |
| ViaBTC-Solo | 0 | 12,108 | 0 |
| AntPool | 5,488 | 0 | 0 |
| 2Miners | 0 | 0 | 4,331 |
| Sluicey Pool | 4,287 | 0 | 8 |
| ZEC Mining Pool | 2,172 | 0 | 0 |
| NiceHash | 0 | 0 | 528 |

ViaBTC is a good example of why this counts blocks and not companies. Its main pool tags every block Zakura, and its solo pool tags every block Zebra.

The untagged blocks aren't a mystery crowd. 2Miners and NiceHash account for 4,859 of the 5,305. Both write their own name in the block and no software mark, so we can't tell what they run.

If one large pool changed its software, these shares would jump overnight, even though only a few servers had changed. To see what the rest of the network runs, count nodes instead.

## What a tag looks like

The first transaction in every block, called the coinbase, has a small space where the miner can write anything. The API returns it as `coinbase_hex`.

[Block 3,691,269](https://zecblock.com/block/3691269), mined by Kryptex, contains just `f09fa693`. Those four bytes are Zebra's mark, a zebra emoji. Zakura's is `f09f8cb8`, a cherry blossom.

[Block 3,698,330](https://zecblock.com/block/3698330), from 2Miners, decodes to "2Miners https://2miners.com" and has neither mark.

ZecBlock sorts blocks with these rules:

- Zakura or Zebra: the block contains that program's four bytes, or text such as `/Zakura:1.2.3/` or `/Zebra 2.0/`.
- zcashd: the block contains text such as `/zcashd:6.1.0/`. We match this older node program by text only.
- Conflicting: the block matches more than one of these.
- Unknown: the block matches none of them, or the space is empty.
- Missing: we don't have readable data for the block.

The version needs two or three numbers separated by dots, and can end in something like `-rc1`. Capital letters don't matter. Every block stays in the total, whichever group it lands in.

## Look it up

You can filter the [blocks list](https://zecblock.com/blocks?software=zakura) by software, or see the history on the [concentration page](https://zecblock.com/mining/concentration).

For the API, fixed dates need `period=custom`:

```bash
curl 'https://api.zecblock.com/v1/mining/software?period=custom&from=2026-11-23&to=2026-12-22'
```

Trimmed; the response wraps this in `data`:

```json
{
  "totalBlocks": 103655,
  "categories": [
    { "software": "zebra", "blocks": 17475, "share": 0.16858810477063335 },
    { "software": "zakura", "blocks": 80875, "share": 0.78023250205007 },
    { "software": "other", "label": "zcashd", "blocks": 0, "share": 0 },
    { "software": "unknown", "blocks": 5305, "share": 0.051179393179296706 }
  ]
}
```

The table by pool comes from the blocks list. Each request reports how many blocks matched in `meta.page.total`:

```bash
curl 'https://api.zecblock.com/v1/blocks?pool=2Miners&software=unknown&from=2026-11-23&to=2026-12-22&limit=1'
```

In [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, the daily totals are in `software_daily`:

```sql
SELECT software, sum(blocks) AS blocks
FROM software_daily
WHERE date >= '2026-11-23' AND date <= '2026-12-22'
GROUP BY software
ORDER BY blocks DESC
```
