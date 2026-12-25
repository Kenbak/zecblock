---
title: "Is Zcash quantum-safe?"
summary: "Not fully. ZEC can be held in post-quantum Bonsai coins, but older transparent addresses and all shielded pools still rely on elliptic curves. An Ironwood upgrade is targeted for January 2027."
reviewed: "2026-12-23"
releaseAt: "2026-12-24"
category: "quantum"
sources:
  - label: "ZecBlock quantum readiness"
    url: "https://zecblock.com/quantum"
  - label: "ZIP 2005: Ironwood Quantum Recoverability"
    url: "https://zips.z.cash/zip-2005"
  - label: "ZIP 273: Post-Quantum Transparent Protocol"
    url: "https://zips.z.cash/zip-0273"
  - label: "ZIP 274: Bonsai signature scheme"
    url: "https://zips.z.cash/zip-0274"
  - label: "ZIP 280: Deployment of the NU8 Network Upgrade"
    url: "https://zips.z.cash/zip-0280"
  - label: "ZIP 219: Disabling Addition of New Value to the Sapling Pool"
    url: "https://zips.z.cash/zip-0219"
  - label: "ZIP 2006: Restricting Transfers into the Orchard Pool"
    url: "https://zips.z.cash/zip-2006"
  - label: "Draft ZIPs for Xiphos and full post-quantum privacy (zcash/zips #1499)"
    url: "https://github.com/zcash/zips/pull/1499"
  - label: "Bonsai README, security status"
    url: "https://github.com/valargroup/bonsai"
tags: ["quantum", "privacy", "shielded", "network"]
related: ["move-zec-to-quantum-safe-address", "zcash-quantum-exposed-supply-vs-bonsai", "orchard-to-ironwood-migration", "what-does-a-zcash-unified-address-reveal"]
---

Not fully. Since the NU8 network upgrade on December 17, 2026, you can hold ZEC in Bonsai coins, a new kind of transparent coin whose signatures quantum computers aren't known to break. Everything else, including older transparent addresses and all the shielded pools, still depends on elliptic-curve cryptography that a large quantum computer would break.

The next step has a target. Zcash Labs plans to upgrade Ironwood, the newest shielded pool, in January 2027 so that a quantum computer couldn't counterfeit ZEC in it. Holders wouldn't need to move their coins.

No quantum computer publicly known today can run these attacks, and nobody can say reliably when one will.

## The short version, by type of ZEC

| Where the ZEC is | Could a quantum computer steal it? | What helps |
|---|---|---|
| `t1` or `t3` address, public key already on chain | Yes | Move it |
| `t1` or `t3` address, key never shown | Not while it sits there. The key is exposed when it spends | Move it before the risk is real |
| Bonsai coin (`tu1` address) | Not by any known attack | Nothing more for theft, but it is public |
| Ironwood | Yes, under today's rules | Stay there: an upgrade is planned, and its notes are built to be recoverable |
| Orchard, Sapling, Sprout | Yes | Move Orchard and Sapling funds to Ironwood. Sprout can no longer be spent |

## Transparent addresses: the public key is what matters

Ordinary transparent spends are signed with ECDSA. A large enough quantum computer could work out the private key from the public key, then sign as the owner.

A typical `t1` address is only a hash of the public key, so the key stays hidden until the first spend. After that it is on chain permanently, and anything left at the address, or sent there later, is exposed.

A hidden key is a partial defense. It becomes visible when you broadcast a spend, before the transaction is confirmed, and ZIP 2005 counts that window as an attack path too.

At 17:39 UTC on December 23, 2026, ZecBlock counted 6,717,580 ZEC behind public keys that are already on chain.

## Shielded pools: hidden, but not quantum-safe

It is easy to assume shielded ZEC is safe because the chain shows no public key or balance. ZIP 2005 says otherwise. It lists what an attacker who can solve discrete logarithms, as a quantum computer could, would be able to do.

They could counterfeit, by forging proofs that create ZEC inside a pool. Zcash caps how much can leave a pool at what went in, but forged value inside it might not be noticed.

They could steal, by spending other people's notes even without knowing their shielded addresses. A single solved logarithm is enough to start.

They could read payments sent to an address they know, including old ones already recorded on chain. This is the "harvest now, decrypt later" problem. If they never learn the address, the proofs don't give those details away.

## What is planned for Ironwood

These are two separate steps.

The first is protection against counterfeiting. According to [ZecBlock's quantum page](https://zecblock.com/quantum), Zcash Labs is targeting January 2027 for an in-place upgrade that makes Ironwood post-quantum sound. There is no new pool to move to. The activation block hasn't been set.

The second is privacy. [Draft ZIPs](https://github.com/zcash/zips/pull/1499) for a design called Xiphos propose adding post-quantum encryption to shielded payments. They have no date. New encryption can't protect payments already on chain.

## What Ironwood already does

Ironwood notes are built differently from Orchard, Sapling and Sprout notes. If the current shielded protocols ever had to be switched off, a future Recovery Protocol could let owners prove a claim to their Ironwood notes and move them.

The note format is live, and ZIP 2005 is final. The Recovery Protocol itself is only outlined, so nobody can use it today.

ZIP 2005 covers only Ironwood. A [proposal from December 22](https://forum.zcashcommunity.com/t/60414), co-authored by ZecBlock, expects recovery for Sapling and Orchard too, targeted for January 2027. It isn't live yet, and Sapling keys exported without a seed phrase may not be covered. The same proposal would pause Sapling withdrawals on January 12 until recovery is ready. Orchard has been closed to new value since July 2026 (ZIP 2006) and Sapling since NU8 (ZIP 219), but you can still move funds out of both.

So Ironwood today is quantum-recoverable, which isn't the same as quantum-safe.

## What NU8 and Bonsai changed

NU8 activated at [block 3,685,000](https://zecblock.com/block/3685000). It added a transparent output that only a post-quantum signature can spend. The signature scheme, Bonsai, is derived from SPHINCS+ and rests on the BLAKE2 hash functions. The known quantum shortcut against hashes, Grover's algorithm, speeds up a search. It doesn't break them the way Shor's algorithm breaks elliptic curves.

Using it is optional. Old transparent addresses work as before, and coins stay where they are until the owner moves them.

It isn't private. Bonsai balances, amounts and links between payments are public.

It is also young. On December 23, 2026 the Bonsai README said several parts of the scheme still require review. ZIP 274 gives a security argument and says it isn't a full proof for this version. ZIPs 273, 274 and 280 were still marked Draft, although the upgrade is live.

## What has no plan yet

Old transparent coins whose owners never move them have no agreed answer. ZIP 2007, on recovering some transparent addresses, is only a reserved number.

There is also a draft for an [emergency freeze of the shielded pools](https://github.com/zcash/zips/issues/1539). It isn't active.

## How to follow it on ZecBlock

The [quantum readiness page](https://zecblock.com/quantum) shows exposed transparent ZEC, Bonsai adoption and upgrade status. [Network upgrades](https://zecblock.com/network/upgrades#nu8) covers NU8 itself.

The pool balances are one call away, with no key:

```bash
curl 'https://api.zecblock.com/v1/shielded-pools/overview'
```

This is from 17:36 UTC on December 23, 2026, in zatoshis (100,000,000 to 1 ZEC). Trimmed; the response wraps this in `data`.

```json
{
  "current": {
    "sprout": 1222421094946,
    "sapling": 24533334041861,
    "orchard": 23419443743523,
    "ironwood": 441486068380443,
    "transparent": 1211947061281766,
    "bonsai": 507870205014,
    "bonsaiHeight": 3707750
  }
}
```

`bonsai` is part of `transparent`, so don't add them. At that point Ironwood held 4,414,860.68 ZEC, 90% of shielded ZEC. The three older pools held 491,751.99 ZEC between them, none of it recoverable under ZIP 2005. Bonsai held 5,078.70 ZEC, about 0.04% of transparent ZEC.
