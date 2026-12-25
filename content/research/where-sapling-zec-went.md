---
title: "Where did Zcash's Sapling ZEC go?"
summary: "Zcash's Sapling pool fell from 502,380 to 244,905 ZEC between September 28 and December 24, 2026. Of the ZEC that left, 71.8% moved to Ironwood, the newest shielded pool, and 2.5% went straight to a labelled exchange."
published: "2026-12-25"
category: "privacy"
featured: true
sources:
  - label: "ZecBlock API: GET /v1/shielded-pools/sources (Sapling, September 29 to December 24, 2026)"
    url: "https://api.zecblock.com/v1/shielded-pools/sources?pool=sapling&from=2026-09-29&to=2026-12-24"
  - label: "ZecBlock SQL dataset value_pools_daily (Zift)"
    url: "https://zecblock.com/zift"
  - label: "Proposal to pause Sapling withdrawals on January 12 (Zcash Community Forum)"
    url: "https://forum.zcashcommunity.com/t/60414"
  - label: "Zcash Foundation: ZCAP poll on the Sapling pause"
    url: "https://forum.zcashcommunity.com/t/60477"
  - label: "ZIP 219: no new value into Sapling"
    url: "https://zips.z.cash/zip-0219"
tags: ["sapling", "ironwood", "shielded", "migration"]
related: ["how-much-zec-is-shielded", "what-can-a-zcash-explorer-see", "is-zcash-quantum-safe", "orchard-to-ironwood-migration", "shielded-pool-balances-vs-flows"]
---

Sapling, one of Zcash's older shielded pools, held 502,379.54 ZEC at the end of September 28, 2026. By the end of December 24 it held 244,905.00. More than half of it had gone in under three months.

Most of it stayed shielded. Of all the ZEC that left Sapling in that time, 71.8% moved straight into Ironwood, the newest shielded pool.

This matters now because of an open vote. On December 22, ten organisations [proposed pausing Sapling withdrawals](https://forum.zcashcommunity.com/t/60414) on January 12, 2027, until a quantum-safe way to recover the funds is live. **ZecBlock is one of the ten co-authors.** This article covers what the chain shows. It doesn't tell you how to vote.

## Where it went

Between September 29 and December 24, 356,702.67 ZEC left Sapling:

| Destination | ZEC | Share | Transactions |
|---|---:|---:|---:|
| Ironwood | 256,246.09 | 71.8% | 564 |
| Transparent addresses | 91,348.93 | 25.6% | 6,716 |
| Labelled exchange wallets | 9,000.00 | 2.5% | 9 |
| Bonsai (post-quantum transparent) | 106.02 | 0.03% | 6 |

Fees took the last 1.62 ZEC.

Over the same period 99,228.13 ZEC came in, all of it before the NU8 upgrade closed Sapling to new deposits on December 17. That leaves a net fall of 257,474.54 ZEC, which matches the change in the pool's balance exactly.

Mining probably explains part of the transparent row. Some 70,047.73 ZEC of the inflow was mining rewards, shielded into Sapling. Rewards that pass through the pool and are then paid out to transparent addresses count on both sides.

## Five days did most of the work

The pool didn't drain steadily. Five days account for 87.7% of the net fall:

| Day (UTC) | Net change (ZEC) | Moved to Ironwood (ZEC) |
|---|---:|---:|
| September 29 | −22,053.33 | 21,527.71 |
| October 24 | −53,483.12 | 52,677.65 |
| November 26 | −110,957.25 | 106,070.46 |
| November 29 | −19,910.53 | 19,900.48 |
| November 30 | −19,489.63 | 20,100.49 |

On each of them, almost everything that left went to Ironwood.

All five came before the pause was proposed. When it was published, late on December 22, Sapling was already down to about 246,000 ZEC.

## What is still there

At the end of December 24, Sapling held 244,905.00 ZEC, or 1.43% of all ZEC. It has been quiet since deposits closed: in the seven days from December 18 to 24, the balance fell by 2,989.08 ZEC.

The chain can't tell us much more than that. Everyone can see the pool's total and what crosses its edge. Nobody can see who owns the rest, how many people that is, or how long the coins have been sitting there. A quiet pool may hold forgotten wallets, patient holders, or both.

## What the proposal says

The proposal calls the pause "purely precautionary". It says the known attacks on Sapling's cryptography are out of reach today, but have been improving. Ironwood and Orchard are not affected.

If the pause goes ahead:

- Every Sapling transaction stops, so nobody can move the coins, including an attacker.
- Coins still in Sapling stay where they are. Holders would use their seed phrase to recover them once the new method is live. It is targeted for January, and no activation block has been set.
- Keys exported without a seed phrase, for example from an old zcashd wallet, may not be covered. The proposal asks those holders to move before January 12.

Two advisory polls, one of coinholders and one of the Zcash Community Advisory Panel, run until January 5. Miners can signal too, and ZecBlock [tracks their ballots](https://zecblock.com/governance/sapling-pause-miner-poll).

## If you still have ZEC in Sapling

Moving out is an ordinary send, and it works today. Update your wallet first. Zodl 3.24 and Vizor 0.0.73 have a Sapling to Ironwood migration built in. Zkool can import a Sapling key exported without a seed phrase and send from it, according to Cryppit. In Vizor, Keystone and Ledger accounts can't move Sapling funds. Cryppit also keeps a [list of wallets that can move Sapling funds](https://cryppit.github.io/zcash-readiness/sapling/).

It is also worth checking old wallets and backups. Sapling addresses start with `zs1`.

Two things to know before you move:

- **The amount is public.** Moving between pools shows how much moved, though not who moved it. Sending a whole balance at once reveals its size.
- **Nobody needs your seed phrase to help you.** Treat any offer to move or unlock funds for you as a scam.

## Check it yourself

```bash
curl -s 'https://api.zecblock.com/v1/shielded-pools/sources?pool=sapling&from=2026-09-29&to=2026-12-24'
```

Amounts are in zatoshis, and 100,000,000 zatoshis make 1 ZEC. The live balance is on the [pools page](https://zecblock.com/pools).

## Method and coverage

- **Window:** 87 completed UTC days, September 29 to December 24, 2026. Balances are end-of-day values from the `value_pools_daily` dataset.
- **Destinations:** read from each transaction that takes value out of Sapling. When one transaction pays several destinations, its value is split between them in proportion.
- **One step only:** we count where the ZEC went first. Coins sent to a transparent address may have been shielded or sent to an exchange later.
- **Exchanges:** only wallets ZecBlock has labelled. Deposits to unlabelled exchange addresses count as transparent, so 2.5% is a minimum.
- **Transactions are not people.** One holder can make many, and one transaction can serve many holders.
