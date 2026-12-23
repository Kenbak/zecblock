---
title: "What is Zcash's circulating supply?"
summary: "17,111,745.47 ZEC on December 23, 2026, out of a 21 million cap. That includes 85,658.02 ZEC in lockboxes nobody can spend yet, and leaves out 421.72 ZEC set aside for future block rewards."
reviewed: "2026-12-23"
releaseAt: "2027-01-10"
category: "network"
sources:
  - label: "ZecBlock network page: supply and accounting"
    url: "https://zecblock.com/network"
  - label: "ZecBlock pools"
    url: "https://zecblock.com/pools"
  - label: "ZIP 235: Remove 60% of Transaction Fees From Circulation"
    url: "https://zips.z.cash/zip-0235"
  - label: "ZIP 237: Halving-Preserving Issuance"
    url: "https://zips.z.cash/zip-0237"
  - label: "ZIP 233: Removing Funds From Circulation"
    url: "https://zips.z.cash/zip-0233"
  - label: "ZIP 1015: Block Subsidy Allocation for Non-Direct Development Funding"
    url: "https://zips.z.cash/zip-1015"
  - label: "ZIP 1018: Future Dev and Legal Defense Fund Lockbox"
    url: "https://zips.z.cash/zip-1018"
  - label: "ZecBlock REST API: GET /v1/network/supply and /v1/network/accounting"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock SQL workspace (Zift)"
    url: "https://zecblock.com/zift"
tags: ["network", "supply", "lockbox", "nsm", "api"]
related: ["when-is-the-next-zcash-halving", "how-much-zec-is-shielded", "zcash-quantum-exposed-supply-vs-bonsai", "zatoshi-float-parsing-bugs"]
---


There were 17,111,745.47 ZEC on December 23, 2026, at block 3,707,750. The cap is 21 million.

That is the number ZecBlock reports as circulating supply, and it is every ZEC that has been issued. Some of it can't be spent. Depending on what you need the number for, you may want to take those parts out.

## Where all the ZEC is

Zcash nodes keep a running balance for seven pools of money. They add up to the total exactly.

| Pool | ZEC | What it is |
|---|---:|---|
| Transparent | 12,119,480.32 | Public balances, including post-quantum Bonsai coins |
| Ironwood | 4,414,855.14 | The newest shielded pool |
| Sapling | 245,333.34 | Older shielded pool, withdrawals only |
| Orchard | 234,194.44 | Older shielded pool, withdrawals only |
| Development fund lockbox | 84,710.06 | 12% of new ZEC |
| Sprout | 12,224.21 | The first shielded pool, no longer spendable |
| Future Dev and Legal Defense Fund lockbox | 947.96 | 8% of new ZEC since December 2026 |
| Total | 17,111,745.47 | |

## What can't be spent

The two lockboxes together hold 85,658.02 ZEC. They are balances kept by the protocol, with no address and no key. Only a future network upgrade can release them. The API calls them `lockbox` and `fdldf`.

Sprout holds another 12,224.21 ZEC. The NU7 upgrade in November 2026 ended the type of transaction needed to spend it.

Take all three out and you get 17,013,863.24 ZEC. That is still an upper limit on what people can use, because it includes coins whose owners have lost their keys, and nobody can count those.

## The reserve that isn't in the total

A separate 421.72 ZEC sits outside the supply figure. It belongs to the Network Sustainability Mechanism, or NSM, which collects ZEC now and pays it out later as extra block rewards, starting at block 8,939,664 ([ZIP 237](https://zips.z.cash/zip-0237)).

It started with ZEC that miners had left unclaimed before the November 2024 upgrade. Two things have added to it since:

- 60% of the transaction fees in each block, since NU7 ([ZIP 235](https://zips.z.cash/zip-0235)).
- Anything a sender chooses to give up, since the NU8 upgrade in December 2026 ([ZIP 233](https://zips.z.cash/zip-0233)).

The numbers match to the last zatoshi (100,000,000 zatoshis make 1 ZEC):

```text
Starting balance, block 3,543,404     36,858,445,520
60% of fees since NU7                + 5,313,268,114
Given up by senders since NU8        +        23,300
Reserve at block 3,707,750           = 42,171,736,934 zatoshis
```

So most of the reserve is the old unclaimed ZEC. Don't use its balance as a measure of fees.

## How one block's fees are split

The 60% is rounded down once per block, and the miner's share is what is left. In [block 3,707,742](https://zecblock.com/block/3707742), users paid 40,826 zatoshis:

```text
To the reserve:  floor(40,826 x 3 / 5) = 24,495
To the miner:    40,826 - 24,495       = 16,331
```

If you calculate the miner's 40% directly, you can be off by one zatoshi. Subtract instead.

## Get the numbers

The [network page](https://zecblock.com/network) shows supply, lockboxes and the reserve, and the [pools page](https://zecblock.com/pools) charts each balance. From the API:

```bash
curl 'https://api.zecblock.com/v1/network/accounting'
```

Trimmed; the response wraps this in `data`:

```json
{
  "nodeHeight": 3707750,
  "circulatingSupplyZat": "1711174546958284",
  "nsmBalanceZat": "42171736934"
}
```

`circulatingSupplyZat` includes both lockboxes. For the seven pools one by one, use `/v1/network/supply`.

The parts of the reserve are at `/v1/network/accounting/history?period=30d`. In that response, `totals` covers everything since NU7 whatever period you ask for, and `selected` covers only your period. `reserve` has the starting balance, and `zip233` has what senders gave up.

`reissuanceZat` is `null` for now because the node doesn't report it. Treat it as unknown.

For history, use SQL in [Zift](https://zecblock.com/zift), ZecBlock's query workspace:

```sql
SELECT date, height, observed_blocks, day_blocks, chain_supply, lockbox, fdldf, nsm
FROM value_pools_daily
ORDER BY date DESC
LIMIT 7
```

Each row holds the balances at the last block we observed that day, so compare days but don't add them up. If `observed_blocks` is lower than `day_blocks`, we missed some, and the row may stop just before the day's last block. The table starts on September 28, 2026, and `fdldf` is empty before NU8.
