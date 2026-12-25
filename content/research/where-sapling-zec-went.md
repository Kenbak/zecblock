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
  - label: "Botrel: A General Cube-Root Discrete Logarithm Attack on Pairing-Based Cryptography (ePrint 2026/3546, preprint)"
    url: "https://eprint.iacr.org/2026/3546"
  - label: "ecdlp.live: BLS12-184 solved, December 19, 2026"
    url: "https://ecdlp.live/proof/3637"
  - label: "Draft ZIP: Emergency Freeze of Shielded Pools"
    url: "https://github.com/zcash/zips/pull/1540"
  - label: "ZIP 209: pool balances cannot go negative"
    url: "https://zips.z.cash/zip-0209"
  - label: "ZIP 219: no new value into Sapling"
    url: "https://zips.z.cash/zip-0219"
tags: ["sapling", "ironwood", "shielded", "migration"]
related: ["how-much-zec-is-shielded", "what-can-a-zcash-explorer-see", "is-zcash-quantum-safe", "orchard-to-ironwood-migration", "shielded-pool-balances-vs-flows"]
---

Sapling, one of Zcash's older shielded pools, held 502,379.54 ZEC at the end of September 28, 2026. By the end of December 24 it held 244,905.00. More than half of it had gone in under three months.

Most of it stayed shielded. Of all the ZEC that left Sapling in that time, 71.8% moved straight into Ironwood, the newest shielded pool.

This matters now because of an open vote. On December 22, ten organisations [proposed pausing Sapling withdrawals](https://forum.zcashcommunity.com/t/60414) on January 12, 2027, until a quantum-safe way to recover the funds is live. **ZecBlock is one of the ten co-authors.** This article covers where the ZEC went, and why the pause is being proposed.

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

## Why pause a pool that isn't broken?

There is now a proposal to [pause Sapling withdrawals](https://forum.zcashcommunity.com/t/60414) on January 12, until a quantum-safe way to recover the funds is live. ZecBlock is one of its ten co-authors. Here is why.

Sapling's proofs rely on a curve called BLS12-381, which Ethereum uses too. Breaking it was thought to take about 2^126 steps. On December 17, a researcher released [a new attack](https://eprint.iacr.org/2026/3546) that brings this down to about 2^85 on paper. Two days later, someone [solved a much smaller cousin of the curve](https://ecdlp.live/proof/3637) in six and a half hours.

Nobody is known to be able to do this to Sapling today. The new attack would need an impractical amount of memory. But the safety margin got thinner in a matter of weeks, and Zcash's standard is that attacks stay clearly out of reach.

Ironwood and Orchard use different curves. No comparable progress has been shown against them.

## What is at risk

Someone who broke the curve could forge withdrawals and take ZEC that was never theirs. Closing Sapling to deposits doesn't prevent that.

The damage would have a ceiling. [Zcash's rules](https://zips.z.cash/zip-0209) never let more ZEC leave a pool than went in, so the total supply would hold. The most anyone could take is what is still in Sapling: 244,905 ZEC.

But that ZEC belongs to the people still in the pool.

## Why set a date now

- **A pause stops everyone, including an attacker.** The coins stay where they are.
- **Recovery depends on a clean record.** Owners would prove their claim using Sapling's own history. That only works if the pool stopped before anyone could forge entries in it, so waiting for proof of an attack could be too late.
- **A planned date gives people time to move.** In June, a bug in Orchard had to be contained with an emergency fork, [written under time pressure](https://github.com/zcash/zips/pull/1540).

Two advisory polls, one for coinholders and one for the Zcash Community Advisory Panel, run until January 5. If you can vote, [read the options](https://forum.zcashcommunity.com/t/60477) and have your say. Miners can signal too, and we [track their ballots here](https://zecblock.com/governance/sapling-pause-miner-poll).

## Move it to Ironwood

If you still have ZEC in Sapling, move it to Ironwood now.

Ironwood is where Zcash is building its post-quantum protection. The next upgrade, NU9, is targeted for January and is planned to protect Ironwood against quantum forgery and theft. It happens in the same pool, so there is no new pool to move to later.

Moving is an ordinary send. Update your wallet first. Zodl 3.24 and Vizor 0.0.73 have a Sapling to Ironwood migration built in. Zkool can import a Sapling key exported without a seed phrase and send from it, according to Cryppit. In Vizor, Keystone and Ledger accounts can't move Sapling funds. Cryppit also keeps a [list of wallets that can move Sapling funds](https://cryppit.github.io/zcash-readiness/sapling/).

If your key was exported without a seed phrase, for example from an old zcashd wallet, the planned recovery may not cover it. The proposal asks those holders to move before January 12.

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
