---
title: "Who is moving ZEC into quantum-safe Bonsai coins?"
summary: "In the week after NU8, 5,981.53 ZEC moved into quantum-resistant Bonsai coins across 388 deposits. Shielded pools supplied 1,387.25 ZEC, and 34 addresses with exposed keys began moving coins too."
reviewed: "2026-12-24"
releaseAt: "2026-12-30"
category: "quantum"
sources:
  - label: "ZecBlock SQL datasets post_quantum_blocks, post_quantum_sources, post_quantum_transactions, quantum_exposure_daily and labels (Zift)"
    url: "https://zecblock.com/zift"
  - label: "ZecBlock REST API: GET /v1/transactions/{txid}"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock quantum readiness"
    url: "https://zecblock.com/quantum"
  - label: "Transaction 0f37718f…488f (134 ZEC from a labelled Kraken wallet)"
    url: "https://zecblock.com/tx/0f37718f2c2ecd376082fb7a3730ff315eb062ddcdffc215e2cce66af19e488f"
  - label: "Transaction 74c8f140…9bcf (140.29 ZEC into Bonsai)"
    url: "https://zecblock.com/tx/74c8f140412e055679e4b9dc2f211a4d7dc93b2ff5fb9989c6ca439ae3e19bcf"
tags: ["quantum", "bonsai", "nu8", "exchanges", "transparent addresses"]
related: ["nu8-bonsai-first-five-days", "zcash-quantum-exposed-supply-vs-bonsai", "move-zec-to-quantum-safe-address", "is-zcash-quantum-safe"]
---

Early adopters are already putting ZEC into quantum-resistant coins. Bonsai arrived with the NU8 upgrade on December 17, 2026. By the end of December 23 (UTC), 5,981.53 ZEC had gone in, from holders of both transparent and shielded ZEC.

Nobody has to do this yet. No quantum computer able to attack Zcash is known to exist, and moving to Bonsai is optional. These are early movers.

## Hundreds of deposits, most of them small

We count 388 deposits, meaning transactions that created Bonsai coins without spending any. The median was 0.0118 ZEC.

| Deposit size | Deposits | ZEC | Share of ZEC |
|---|---:|---:|---:|
| 1,000 ZEC or more | 1 | 3,971.73 | 66.40% |
| 100 to under 1,000 | 4 | 1,059.18 | 17.71% |
| 10 to under 100 | 24 | 805.18 | 13.46% |
| 1 to under 10 | 38 | 125.54 | 2.10% |
| 0.1 to under 1 | 49 | 15.65 | 0.26% |
| Under 0.1 | 272 | 4.14 | 0.07% |

Small deposits under 0.1 ZEC make up 70% of the count, a cheap way to try a new coin type. The top row is the transfer we covered in [the first five days of Bonsai](/research/nu8-bonsai-first-five-days). It is two thirds of the ZEC, so the totals lean heavily on one move.

## Shielded ZEC is a strong share

By count, shielded pools led narrowly: 195 deposits came only from them, 189 only from older transparent addresses, and 4 from both.

| Came from | ZEC | Share |
|---|---:|---:|
| Older transparent addresses, key not exposed | 4,448.25 | 74.37% |
| Older transparent addresses, key already exposed | 146.03 | 2.44% |
| Shielded pools | 1,387.25 | 23.19% |
| Block rewards | 0 | 0% |

Set the one very large transfer aside and shielded pools supplied 69.02% of the rest. We can see how much left them, but not who sent it, which is how shielded ZEC is meant to work.

About half of the shielded amount was a short visit. Three deposits totalling 691.36 ZEC, the largest of them [555.36 ZEC](https://zecblock.com/tx/95a7e0b5e5a3896ebd8bf42a14c10fc86fff3919e360efcc46eb264dbf0cf161), left again within 35 minutes, almost all of it back to Ironwood, the newest shielded pool. Coins can move both ways, and these did.

## Exposed coins have started to move

An address's public key becomes visible the first time it spends. Those are the addresses a quantum computer could attack directly, so they have the most to gain from moving.

Eighty transparent addresses sent ZEC into Bonsai in the first week, and 34 of them already had an exposed key. Together those 34 moved 146.03 ZEC that had been held behind exposed keys. It is a small start next to the 6,702,677.62 ZEC still exposed on December 23, but the route now exists and people are using it. The [quantum page](https://zecblock.com/quantum) tracks both numbers.

## Fresh from an exchange

None of the 80 sending addresses carries a ZecBlock label, so no labelled exchange, mining pool, bridge or foundation address has moved coins in directly.

Some coins did come straight from an exchange first. Eight deposits used coins received directly from Kraken's labelled hot wallet, worth 196.59 ZEC, and five used coins from Binance's, worth 3.19 ZEC. In the largest, [134 ZEC left Kraken's wallet](https://zecblock.com/tx/0f37718f2c2ecd376082fb7a3730ff315eb062ddcdffc215e2cce66af19e488f) on December 19 and [went into Bonsai](https://zecblock.com/tx/74c8f140412e055679e4b9dc2f211a4d7dc93b2ff5fb9989c6ca439ae3e19bcf) 55 minutes later.

## What stayed

In all, 900.05 ZEC moved on again during the week. At the end of December 23, 5,081.40 ZEC was still in Bonsai, spread over 130 addresses. The largest address held 78.16% of it and the top five held 91.91%.

That concentration comes from one big early move, and each new deposit can dilute it. For a first week, 388 deposits from both the transparent and shielded sides of Zcash is a good beginning.

## Method and coverage

- **Window:** blocks 3,685,000 to 3,708,710, from December 17, 03:33:10 UTC to the end of December 23. All 23,711 blocks are included.
- **Flows:** `post_quantum_blocks` for totals, and `post_quantum_sources` for sending addresses and whether their key was exposed. Two transactions that added 0.11 ZEC while also spending Bonsai coins are in the totals but not among the 388 deposits.
- **Deposits, balances and exits:** we read all 583 transactions in `post_quantum_transactions` through `/v1/transactions/{txid}`. Coins not spent by block 3,708,710 add up to the same 5,081.40 ZEC as the flows.
- **Exchange coins:** for each older transparent coin spent in a deposit, we checked whether the transaction that created it spent from a labelled exchange address. We went back one transaction and no further.
- **Labels:** the 475 reviewed public labels in `labels`. An unlabelled address may still belong to an exchange or a pool, so the exchange figures are minimums.
- **Exposed ZEC:** the December 23 row of `quantum_exposure_daily`, at block 3,708,594.
- **Units:** sums were made in zatoshis and are shown in ZEC, rounded to two decimals unless more are given.

An address is not a person. One holder can use many.

This query, for [Zift](https://zecblock.com/zift), lists the sending addresses with any label:

```sql
SELECT s.address, l.label, l.category,
  sum(s.amount) AS zatoshis,
  max(CASE WHEN s.key_was_exposed THEN 1 ELSE 0 END) AS key_exposed
FROM post_quantum_sources s
LEFT JOIN labels l ON l.address = s.address
WHERE s.height BETWEEN 3685000 AND 3708710
GROUP BY 1, 2, 3
ORDER BY zatoshis DESC
```
