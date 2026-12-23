---
title: "Who owns the most ZEC, and what does the rich list hide?"
summary: "Nobody can say. The top 100 addresses hold 59.6% of transparent ZEC, but 47 of them are exchange wallets holding other people's coins, and 28.7% of all ZEC is shielded and on no list."
reviewed: "2026-12-23"
releaseAt: "2027-01-25"
category: "exchanges-and-swaps"
sources:
  - label: "ZecBlock rich list"
    url: "https://zecblock.com/rich-list"
  - label: "ZecBlock API: GET /v1/addresses/rich-list"
    url: "https://api.zecblock.com/v1/addresses/rich-list?limit=100"
  - label: "ZecBlock shielded pools"
    url: "https://zecblock.com/pools"
  - label: "ZecBlock SQL dataset value_pools_daily (Zift)"
    url: "https://zecblock.com/zift"
tags: ["network", "exchanges", "shielded"]
related: ["dormant-zec-coin-age", "where-deshielded-zec-goes", "zatoshi-float-parsing-bugs"]
---

Nobody can say who owns the most ZEC. A rich list ranks transparent addresses, the public kind, and as of December 23, 2026 the biggest names on Zcash's were exchanges holding coins for their customers. Another 28.71% of all ZEC was in shielded pools, where balances per holder are not public.

## What the top 100 looks like

The 100 largest transparent addresses held 7,218,941.49 ZEC on December 23, 2026. That is 59.56% of all transparent ZEC. Grouped by ZecBlock's labels:

| Group | Addresses | ZEC | Share of transparent ZEC |
|---|---|---|---|
| Labeled as an exchange or custodian | 47 | 4,340,926.32 | 35.82% |
| No label | 52 | 2,807,152.29 | 23.16% |
| Protocol disbursement multisig (ZIP 271) | 1 | 70,862.87 | 0.58% |

So 60% of the ZEC in the top 100 is at addresses labeled as exchanges and custodians. The first address on the list is a Binance cold wallet with 540,398.95 ZEC, and the second is Gemini's custody wallet with 452,820.36 ZEC. Both hold coins for customers.

## An address is not an owner

One owner can have many addresses. Four entries in the top 100 are labeled Binance: ranks 1, 4, 6 and 72. Together they hold 1,133,813.48 ZEC, more than twice what the first line shows. A private holder can split coins the same way, and nothing on the chain says so.

One address can also have many owners. An exchange wallet pools the deposits of a large number of customers, so it isn't one whale, and the list can't tell you how unequal ZEC ownership is.

The list had 863,503 transparent addresses in total. The number of people behind them is unknown.

## The part that is missing

At the end of December 22, 2026 (UTC), ZEC was split like this:

| | ZEC |
|---|---|
| Transparent | 12,112,936.62 |
| Shielded pools | 4,912,105.94 |

The shielded pools held 28.71% of the chain's supply. The total in each pool is public, because every amount entering or leaving is visible at the boundary. Who holds it is private. There could be a holder with more ZEC than anyone on the rich list, or none.

It follows that a change on the list needs care. When a large address empties into a shielded pool, it drops off. Its owner may still have every coin.

## What about the unlabeled addresses?

Fifty-two of the top 100 have no label because we have not identified them. Some are probably custody or exchange wallets nobody has matched yet, so 35.82% is best read as a minimum for exchange-held ZEC among these addresses.

Labels are ZecBlock's attribution, drawn from public information and transaction patterns. They can be wrong and they can change. An exchange that moves its cold storage to a new address will look like a new unlabeled whale until the new address is identified.

## Get the list from the API

The [rich list page](https://zecblock.com/rich-list) shows ranks, labels and balances. From the API, you can get up to 500 addresses per page:

```bash
curl -s 'https://api.zecblock.com/v1/addresses/rich-list?limit=100' \
  | jq '.data | {addresses: .pagination.total,
                 top100Zat: .concentration.top100Zat,
                 totalTransparentZat: .concentration.totalTransparentZat,
                 top100Pct: .concentration.top100Pct}'
```

Trimmed; the response wraps this in `data`:

```json
{
  "addresses": 863503,
  "top100Zat": "721894148751124",
  "totalTransparentZat": "1211948030868528",
  "top100Pct": 59.56477756177277
}
```

Use the fields ending in `Zat`, which are exact zatoshis as strings (100,000,000 to 1 ZEC). The plain number fields beside them are for display and can be off by a zatoshi when converted.

To group by label category:

```bash
curl -s 'https://api.zecblock.com/v1/addresses/rich-list?limit=100' \
  | jq -r '.data.addresses | group_by(.category)[]
           | [(.[0].category // "no label"), length,
              (map(.balanceZat | tonumber) | add / 1e8)] | @tsv'
```

```text
no label	52	2807152.29141431
exchange	47	4340926.32314693
foundation	1	70862.87295
```

## Put the shielded share next to it

The pool totals are in the `value_pools_daily` dataset, which you can query in [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, or with the `sql_query` tool on its MCP server:

```sql
SELECT date,
  round((sprout + sapling + orchard + ironwood)::numeric / 100000000, 2) AS shielded_zec,
  round(transparent::numeric / 100000000, 2) AS transparent_zec,
  round(100.0 * (sprout + sapling + orchard + ironwood) / chain_supply, 2) AS shielded_pct
FROM value_pools_daily
ORDER BY date DESC
LIMIT 1
```

It returned 4,912,105.94 shielded, 12,112,936.62 transparent and 28.71% for December 22, 2026. The two amounts don't add up to the full supply because the lockboxes, development funds the protocol holds in reserve, are counted separately.

If you publish a figure from the rich list, say "of transparent ZEC" and give the shielded share with it. Without those, "the top 100 hold 60% of ZEC" is false.
