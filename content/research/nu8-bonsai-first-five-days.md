---
title: "One transfer brought most of the ZEC into Zcash's post-quantum coins after NU8"
summary: "In NU8's first five UTC days, Bonsai post-quantum coins grew to 4,553.67 ZEC. A single transfer on December 21 supplied 3,971.73 ZEC of it. ZEC from addresses whose keys were already public contributed 106.42 ZEC."
published: "2026-12-22"
tags: ["NU8", "Bonsai", "post-quantum", "transparent addresses"]
sources:
  - label: "ZecBlock SQL dataset post_quantum_blocks (one row per block from height 3,684,900)"
    url: "https://zecblock.com/zift"
  - label: "NU8 activation block 3,685,000"
    url: "https://zecblock.com/block/3685000"
  - label: "Transaction e528d397…51c0 (3,971.73 ZEC into Bonsai coins)"
    url: "https://zecblock.com/tx/e528d397b11bcc7600b015eadca7c6a143b22d1dd5623ce03e4919858ec951c0"
  - label: "Transaction 9eebb086…b589 (funding of the sending address)"
    url: "https://zecblock.com/tx/9eebb0861358f87fb5b53aab76610360687a4c21abf13a040b0b40d931fcb589"
  - label: "ZecBlock quantum exposure page"
    url: "https://zecblock.com/quantum"
  - label: "Zcash Weekly, December 20, 2026 (NU8 activation coverage)"
    url: "https://zecblock.com/newsletter/weekly-2026-12-20"
category: "quantum"
---

NU8 activated at [block 3,685,000](https://zecblock.com/block/3685000) on December 17, 2026 at 03:33:10 UTC. It introduced Bonsai, a transparent coin type secured by a hash-based signature scheme designed to resist quantum attacks. Moving ZEC into Bonsai is optional, so the first days show who acts early.

At the close of December 21 UTC, Bonsai coins held **4,553.67240245 ZEC**. Until December 20 the total grew slowly, to 371.81 ZEC. On December 21 one transaction added 3,971.72962287 ZEC.

## Day by day

Net change in Bonsai coins per UTC day (inflows minus outflows and fees). Every block from 3,685,000 to 3,701,801 is included.

| UTC day | Blocks | Bonsai transactions | Net into Bonsai (ZEC) | Running total (ZEC) |
|---|---|---|---|---|
| Dec 17 (from 03:33) | 2,975 | 113 | 12.03062315 | 12.03062315 |
| Dec 18 | 3,433 | 210 | 64.64611224 | 76.67673539 |
| Dec 19 | 3,472 | 37 | 199.63444701 | 276.31118240 |
| Dec 20 | 3,452 | 31 | 95.49722358 | 371.80840598 |
| Dec 21 | 3,470 | 54 | 4,181.86399647 | 4,553.67240245 |

A Bonsai transaction is one that creates or spends a Bonsai coin. There were 445 in total:

- 288 moved value into Bonsai coins.
- 81 moved value out.
- 76 did both.
- 190 also touched a shielded pool.

No block reward has been paid into Bonsai coins yet.

## Where the ZEC came from

| Flow | ZEC |
|---|---|
| In, from older (legacy) transparent addresses | 4,252.10888997 |
| In, from shielded pools | 448.26441885 |
| In, from block rewards | 0 |
| Out, to shielded pools | 86.68422355 |
| Out, to legacy transparent addresses | 59.95472358 |
| Fees | 0.06195924 |
| **Net change** | **4,553.67240245** |

Forty-nine legacy transparent addresses sent ZEC into Bonsai coins.

### One transfer, 93%

[Transaction e528d397…51c0](https://zecblock.com/tx/e528d397b11bcc7600b015eadca7c6a143b22d1dd5623ce03e4919858ec951c0) in block 3,700,400 (December 21, 14:22:42 UTC) moved 3,971.72962287 ZEC from one transparent address into Bonsai coins. That is 93.4% of the legacy transparent inflow.

The sending address was new. It first appeared in [transaction 9eebb086…b589](https://zecblock.com/tx/9eebb0861358f87fb5b53aab76610360687a4c21abf13a040b0b40d931fcb589) in block 3,696,977 (December 20, 14:35:02 UTC). That transaction combined 3,973.12283028 ZEC from two other transparent addresses and sent 1.39228741 ZEC back to one of them as change. The sending address took part in only those two transactions. None of the three addresses carries a ZecBlock label.

## Exposed keys moved little

A transparent address exposes its public key once it has spent from it. A quantum computer able to derive private keys from public keys could then spend whatever that address still holds.

- **ZEC from already-exposed keys:** 106.41613036. It came from 21 of the 49 sending addresses and made up 2.5% of the legacy inflow.
- **Exposed ZEC still on legacy addresses:** 6,742,122.80165320 at block 3,701,677 (ZecBlock's December 21 snapshot). The amount moved is about 0.002% of it.

The large transfer counts as unexposed because it passed through a fresh address. The two addresses that funded it published their public keys when they spent, as every transparent spend does.

## Method and coverage

- **Source:** ZecBlock's per-block Bonsai summaries: `post_quantum_blocks` (inflows by origin, outflows by destination, fees), `post_quantum_sources` (legacy inflows by sending address), `post_quantum_transactions` (each transaction's direction) and `quantum_exposure_daily` (the exposed balance).
- **Window:** blocks 3,685,000 to 3,701,801. Header times run from December 17, 03:33:10 to December 21, 23:59:57 UTC; every height is present.
- **Units:** amounts are exact zatoshi sums (1 ZEC = 100,000,000 zatoshis), shown here in ZEC to eight decimals.
- **Attribution:** value entering a Bonsai coin is attributed first to shielded inputs, then to legacy transparent inputs, then to the block reward.
- **What this does not show:** these figures describe transactions, not people. One holder may control several addresses, and the data does not show who made either transfer.

The daily table can be reproduced with this query in [Zift](https://zecblock.com/zift):

```
SELECT date_trunc('day', to_timestamp(timestamp))::date AS date,
  count(*) AS blocks, sum(bonsai_transactions) AS bonsai_transactions,
  (sum(from_shielded) + sum(from_legacy) + sum(from_mining)
   - sum(to_shielded) - sum(to_legacy) - sum(to_fee)) AS net_zatoshis
FROM post_quantum_blocks
WHERE height BETWEEN 3685000 AND 3701801
GROUP BY 1 ORDER BY 1
```

Live figures are on the [quantum exposure page](https://zecblock.com/quantum), and every block and transaction above can be opened in the [ZecBlock Zcash explorer](https://zecblock.com/).
