---
title: "Which Zcash wallets do people actually use?"
summary: "Most shielded Zcash transactions now share one modern wallet default: 58,345 of 74,922 (77.9%) in the 30 days to December 24, 2026. ZODL and Vizor are in that group, and a bigger crowd means better privacy for everyone in it."
reviewed: "2026-12-24"
releaseAt: "2027-01-01"
category: "privacy"
sources:
  - label: "ZecBlock API: GET /v1/privacy/wallet-fingerprints"
    url: "https://api.zecblock.com/v1/privacy/wallet-fingerprints?period=30d"
  - label: "ZecBlock wallet patterns page"
    url: "https://zecblock.com/privacy/wallets"
  - label: "ZecBlock SQL workspace (Zift), dataset transactions"
    url: "https://zecblock.com/zift"
  - label: "ZIP 203: Transaction Expiry"
    url: "https://zips.z.cash/zip-0203"
  - label: "ZIP 318: Orchard to Ironwood migration (draft)"
    url: "https://zips.z.cash/zip-0318"
tags: ["wallets", "privacy", "shielded", "data"]
related: ["zcash-wallet-fingerprints", "zcash-transactions-using-ironwood", "orchard-to-ironwood-migration", "what-can-a-zcash-explorer-see"]
---

Most shielded Zcash activity now comes from software that follows the same modern default, and nearly all of it uses Ironwood, the newest shielded pool. For people who care about privacy, that is very good news.

In the 30 days to December 24, 2026, ZecBlock counted 74,922 shielded transactions. Of those, 58,345 (77.9%) carried the default expiry of a software library that several wallets build on.

The move to Ironwood is just as clear. It opened on July 28. From November 24 to December 23, it was used in 69,901 of 74,802 shielded transactions, or 93.4%.

## Vizor and ZODL, in good company

The largest group of fully shielded payments in our data is the one ZecBlock labels "ZODL / Vizor". These payments start and end inside Ironwood, with no public address on either side. There were 19,922 in the 30 days.

ZecBlock's [wallet page](https://zecblock.com/privacy/wallets) puts three apps in that family: ZODL on iOS, ZODL on Android, and Vizor. We infer the family from public settings and wallet source code. The chain doesn't say which of the three made a payment, so there is no separate number for Vizor here.

That is a strength. A wallet that invents its own settings leaves a small trail of its own. Vizor's place in this family means its users can blend in with ZODL's, and ZODL's with Vizor's. No app in the family has to build a crowd of its own, because they share one.

## One default, many wallets

The setting behind this is the expiry height, the block after which a transaction can no longer be mined. The shared library adds 120 blocks. Before the NU7 upgrade on November 6, it added 40.

Edge, Unstoppable and current versions of Zkool are listed as likely users of the same library default. Together, the group's 58,345 transactions break down like this:

| Shared default, 30 days | Transactions |
|---|---:|
| Transparent address on one side | 37,855 |
| Payment inside Ironwood | 19,922 |
| Orchard and Ironwood together | 515 |
| Payment inside Orchard | 53 |

The first row includes everyday steps such as moving ZEC from a public address into the shielded pool. The last row shows how far wallets have come: only 53 of these payments stayed entirely inside Orchard, the pool Ironwood follows.

## Wallets helped people move

Some of that progress was automated. Over the past year, 10,686 transactions matched the pattern of a wallet moving a balance from Orchard to Ironwood in planned steps. ZecBlock associates that pattern with ZODL and Vizor too.

It follows the approach in [ZIP 318](https://zips.z.cash/zip-0318), a draft standard for wallets: split the balance into round amounts, so that one person's move looks like another's. The wallet does the careful part, and the user doesn't need to know the rules.

## The crowd through the year

We also read the expiry of 3,652 shielded transactions sampled from January 1 to December 23, 2026. In December, 85.0% used the shared default, the highest share of any month.

| 2026 | Sampled | Shared default | One automated sender | Other settings |
|---|---:|---:|---:|---:|
| Jan | 144 | 71.5% | 0 | 28.5% |
| Feb | 173 | 67.1% | 0 | 32.9% |
| Mar | 159 | 73.6% | 0 | 26.4% |
| Apr | 136 | 68.4% | 0 | 31.6% |
| May | 213 | 61.0% | 0 | 39.0% |
| Jun | 180 | 72.8% | 0 | 27.2% |
| Jul | 179 | 74.3% | 0 | 25.7% |
| Aug | 248 | 60.5% | 0 | 39.5% |
| Sep | 841 | 49.9% | 0 | 50.1% |
| Oct | 556 | 55.2% | 30.8% | 14.0% |
| Nov | 577 | 39.7% | 50.6% | 9.7% |
| Dec 1–23 | 246 | 85.0% | 0 | 15.0% |

The lower months have ordinary explanations. In August, 68 of the 98 transactions with other settings matched the long expiry used in automated migration, so they were most likely part of the move to Ironwood. In September total activity jumped, and the default group grew with it, from 150 sampled transactions to 420. Its share fell because transactions with other settings grew faster.

In October and November, what looks like one automated sender added 116,801 near-identical transactions, then stopped on November 20. Without them, the default's share of the November sample would be 80.4%.

## Why sharing a default matters

Shielded transactions already hide the sender, the recipient and the amount. A shared default protects something smaller: the hint about which software you use. When 58,345 transactions in a month carry the same setting, seeing it on one of them says very little.

It is also a benefit wallets give each other. Every app that keeps the common default makes the group larger for all the others, whichever app you prefer. Vizor, ZODL and the rest can compete on design and features while their users share the same cover.

So we can't rank apps by users, and we're glad the chain doesn't let us. What it does show is wallets settling on the same choices, on the newest pool, a few months after it opened.

If you use one of these wallets, keep it updated and leave the default settings alone. That is the easiest way to stay in the crowd.

## Method and coverage

- **Full counts:** `GET /v1/privacy/wallet-fingerprints` for 30 days and one year, fetched December 24, 2026 at 15:45 UTC. Windows run back from the request. They cover shielded, fee-paying transactions and exclude coinbase. The shared default is 36 to 40 blocks left before block 3,543,405 and 106 to 120 from that block on, in transactions that use Orchard or Ironwood. The migration pattern is more than 20,000 blocks left with at least six Orchard actions.
- **Ironwood share:** the `transactions` dataset in [Zift](https://zecblock.com/zift), 30 full UTC days, November 24 to December 23. It counts transactions that touch Ironwood, not value.
- **Sample:** shielded transactions whose ID starts with `7f`, about 1 in 256, with each expiry height read from `GET /v1/transactions/{txid}`. The sample's default column includes Sapling, which the full count leaves out. Monthly shares can be off by three to eight points.
- **Automated sender:** an exact count of 9,166-byte transactions with two Ironwood actions and an 800-zatoshi fee, October 16 to November 20, blocks 3,520,010 to 3,591,461. That it is one sender is inferred from their identical shape and repeated daily counts.
- **Limits:** these are transactions, not people or installs. A matching pattern is consistent with a wallet family and doesn't prove which app was used. Expiry is measured from the block that mined the transaction, so a long wait can push a match out of its range.
