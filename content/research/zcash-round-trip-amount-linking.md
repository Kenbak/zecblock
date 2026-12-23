---
title: "Can shielding and unshielding the same ZEC amount be linked?"
summary: "Often, yes. In the week to December 23, 2026, ZecBlock matched about one in nine withdrawals from shielded pools to an earlier deposit, using public amounts and times."
reviewed: "2026-12-23"
releaseAt: "2027-01-01"
category: "privacy"
sources:
  - label: "ZecBlock privacy risks page"
    url: "https://zecblock.com/privacy-risks"
  - label: "Shielding transaction 162c771b…6c6c (Foundry USA)"
    url: "https://zecblock.com/tx/162c771bbe150a505bd5348f8ce661b2345136dd07767f334cc640d09a816c6c"
  - label: "Deshielding transaction c8db08f5…45f7 (Foundry USA)"
    url: "https://zecblock.com/tx/c8db08f57025f26db9fdf658128bff48b66658a08264111f929cb4dd67ed45f7"
  - label: "The linkage model's source code"
    url: "https://github.com/Kenbak/zecblock/blob/main/server/lib/linkage-model.js"
  - label: "ZIP 213: Shielded Coinbase (rule on spending mining rewards)"
    url: "https://zips.z.cash/zip-0213"
tags: ["privacy", "shielded"]
related: ["zcash-common-amounts-anonymity", "what-can-a-zcash-explorer-see", "zcash-wallet-fingerprints"]
---

Often, yes. The amount entering a shielded pool is public and so is the amount leaving it. If 17.50600359 ZEC goes in and exactly 17.50600359 ZEC comes out a minute later, an observer can flag the two transactions using only their public amounts and times.

In the seven days to 17:36 UTC on December 23, 2026, ZecBlock found 718 such pairs. There were 6,170 withdrawals of at least 0.001 ZEC in the same seven days, so about one in nine could be matched to an earlier deposit.

## A real pair

We use a mining pool here because its addresses are already publicly labeled.

1. [Transaction 162c771b…6c6c](https://zecblock.com/tx/162c771bbe150a505bd5348f8ce661b2345136dd07767f334cc640d09a816c6c) moved 17.50600359 ZEC into Ironwood, Zcash's newest shielded pool, from an address labeled Foundry USA.
2. 87 seconds later, [transaction c8db08f5…45f7](https://zecblock.com/tx/c8db08f57025f26db9fdf658128bff48b66658a08264111f929cb4dd67ed45f7) took 17.50600359 ZEC out of Ironwood, to another address labeled Foundry USA.

Ask the API about the second one:

```bash
curl 'https://api.zecblock.com/v1/transactions/c8db08f57025f26db9fdf658128bff48b66658a08264111f929cb4dd67ed45f7/linkability'
```

Trimmed; the response wraps this in `data`:

```json
{
  "flowType": "deshield",
  "amountZat": 1750600359,
  "linkedTransactions": [
    {
      "txid": "162c771bbe150a505bd5348f8ce661b2345136dd07767f334cc640d09a816c6c",
      "timeDeltaSeconds": -87,
      "linkabilityScore": 99,
      "warningLevel": "HIGH"
    }
  ]
}
```

Mining pools have a reason to do this that has nothing to do with privacy. Zcash's rules don't let a mining reward paid to a transparent address be spent straight to another one. It has to go through a shielded pool first ([ZIP 213](https://zips.z.cash/zip-0213) describes the rule). For somebody who shielded for privacy, the same pattern undoes the point of it.

## What the week looked like

| Seven days to 17:36 UTC, Dec 23, 2026 | |
|---|---|
| Pairs found | 718 |
| Median gap between deposit and withdrawal | 182 seconds |
| Withdrawal within 15 minutes of the deposit | 556 |
| Amounts identical to the zatoshi | 693 |
| Same transparent address on both sides | 152 |
| Touched an address labeled as a mining pool | 289 |

In the 25 pairs where the amounts weren't identical, the withdrawal was smaller by 5,000 to 20,000 zatoshis (0.00005 to 0.0002 ZEC), the size of a network fee.

The mining pairs are 40% of the total, mostly Foundry USA, 2Miners and Kryptex. So one in nine isn't the rate for ordinary users. The real mining share may be higher, because an address without a label can still belong to a pool.

## How the matching works

ZecBlock looks for a withdrawal of at least 0.001 ZEC within seven days of a deposit. The amounts must be equal, or the withdrawal must be smaller by exactly 5,000, 10,000, 15,000 or 20,000 zatoshis.

Then it asks how rare the amount is and whether other deposits or withdrawals fit equally well. If several do, the score is shared between them, and weak candidates aren't published.

That is why an odd amount is so revealing. Between November 23 and December 23, 2026, 17.50600359 ZEC turned up once on each side. A round 1 ZEC appears many times a week, and a match on it means much less.

## How often is a match wrong?

A link is an inference. To see how often amounts match by coincidence, the model was also run with time reversed, so that every "deposit" came after its withdrawal and no match could be real. At the published threshold it accepted 24 of those, against 2,084 matches in the normal direction, or about 1.2%.

That test measures coincidence. It doesn't show that one person made both transactions: an exchange or a swap service can take in a deposit and pay somebody else the same amount. "These two transactions are probably connected" is fair. "The same person owns both addresses" goes further than the evidence.

No match doesn't mean private either. The model ignores splits, sums, gaps longer than seven days and anything it isn't sure about. Someone who knows more about you can do better.

## How to avoid making a pair

Leave the money shielded and pay from the shielded balance directly. If there is no withdrawal, there is nothing to match.

If you do withdraw, don't take out what you put in. A different amount, for a real reason, breaks the simplest match. Changing only the last digits doesn't help much if the time is close.

Let time pass. 77% of the matched withdrawals came within 15 minutes. Waiting helps because more deposits become possible candidates, but it is weak protection by itself if the amount is unusual.

Use a new transparent address on the way out. In 152 of the 718 pairs the same address appeared on both sides, which gives the answer away with no need to compare amounts.

Be careful with splitting. Three withdrawals in a row that add up to the deposit can also be spotted.

## Look up your own

[zecblock.com/privacy-risks](https://zecblock.com/privacy-risks) lists the pairs found recently. The same data comes from the API:

```bash
curl 'https://api.zecblock.com/v1/privacy/risks?period=7d&limit=1'
```

Each pair has an `evidence` object with `sameAmountSeen`, `rivalSources`, `rivalExits` and `sharedAddress`, so you can judge it for yourself. The seven days end when you ask, so your totals will differ from the ones above.

Before you look up your own transaction on any website, remember that the server sees the request.
