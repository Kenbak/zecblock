---
title: "How do I move my ZEC to a quantum-safe address?"
summary: "Use a wallet that supports Bonsai, create a post-quantum tu1 address and send your transparent ZEC there. For private savings, use Ironwood, which is due a post-quantum upgrade."
reviewed: "2026-12-25"
releaseAt: "2026-12-30"
category: "quantum"
sources:
  - label: "ZecBlock quantum readiness"
    url: "https://zecblock.com/quantum"
  - label: "ZecBlock quantum-exposed addresses"
    url: "https://zecblock.com/quantum/exposed"
  - label: "ZIP 273: Post-Quantum Transparent Protocol"
    url: "https://zips.z.cash/zip-0273"
  - label: "ZIP 333: Post-Quantum Transparent Key and Address Derivation"
    url: "https://zips.z.cash/zip-0333"
  - label: "ZIP 2005: Ironwood Quantum Recoverability"
    url: "https://zips.z.cash/zip-2005"
  - label: "ZIP 317: Proportional Transfer Fee Mechanism"
    url: "https://zips.z.cash/zip-0317"
  - label: "Zodl 3.23.0 for Android, release notes"
    url: "https://github.com/zodl-inc/zodl-android/releases/tag/3.23.0-4446"
  - label: "Zodl on the App Store, version history"
    url: "https://apps.apple.com/us/app/zodl-zcash-wallet/id1672392439"
  - label: "Zkool 6.40.1 release notes"
    url: "https://github.com/hhanh00/zkool2/releases/tag/zkool-v6.40.1"
  - label: "Noir Wallet v2.2.0 release notes"
    url: "https://github.com/NoirWallet/noir-wallet/releases/tag/v2.2.0"
  - label: "Zafu changelog"
    url: "https://github.com/rotkonetworks/zafu/blob/v30.0.0/CHANGELOG.md"
  - label: "Zigner: Bonsai signing design note"
    url: "https://github.com/rotkonetworks/zigner/blob/v0.20.0/docs/design/bonsai-pq.md"
  - label: "Zingo PC 3.1.1 release notes"
    url: "https://github.com/zingolabs/zingo-pc/releases/tag/zingo-pc-3.1.1-210"
  - label: "Vizor v0.0.69 release notes (Keystone and Ledger)"
    url: "https://github.com/chainapsis/vizor-wallet/releases/tag/release/v0.0.69"
  - label: "Keystone 3 firmware 4.0.6 release notes"
    url: "https://github.com/KeystoneHQ/keystone3-firmware/releases/tag/4.0.6"
  - label: "zipherd v0.3.0 release notes"
    url: "https://github.com/atmospherelabs-dev/zipher-server/releases/tag/v0.3.0"
tags: ["quantum", "privacy", "wallets", "api"]
related: ["is-zcash-quantum-safe", "zcash-quantum-exposed-supply-vs-bonsai", "zcash-address-balance-and-history", "orchard-to-ironwood-migration", "zcash-transaction-fee"]
---

Open a wallet that supports Bonsai, Zcash's post-quantum transparent coins, create an address that starts with `tu1`, and send your transparent ZEC to it.

If you want privacy, move to Ironwood instead, the newest shielded pool. It isn't quantum-safe today. Zcash Labs is targeting January 2027 for an upgrade that would stop a quantum computer counterfeiting ZEC in it, and you wouldn't have to move your coins again.

Nothing forces you to do this today. No publicly known quantum computer can break these keys yet, so take the time to do it carefully.

## Choose where the ZEC should go

| Destination | Quantum position | Privacy |
|---|---|---|
| Bonsai (`tu1`) | Spending needs a hash-based signature. No known quantum attack | None. Balance and payments are public |
| Ironwood (shielded) | Not quantum-safe yet. Upgrade targeted for January 2027 | Private today |
| New `t1` address, never spent from | Key hidden until you spend | None |
| `t1` address you have spent from | Key already public | None |
| Sapling or Orchard | At risk; recovery is planned but not live | Private today, but move out |

ZIP 2005 tells wallets to move all the funds they control, transparent ones included, into Ironwood, because its notes are built to be recoverable if the current shielded cryptography is ever switched off. That suits most personal savings.

Bonsai suits ZEC that has to stay transparent, such as treasury or exchange funds, or a holder who puts signature safety ahead of privacy.

The January upgrade covers counterfeiting. Protecting the privacy of shielded payments from a quantum computer is a separate step, still in [draft](https://github.com/zcash/zips/pull/1499), with no date.

## Which wallets support Bonsai addresses?

These have public releases that say so, as of December 25, 2026:

| Wallet | Support |
|---|---|
| Zodl for iPhone and Android | Since 3.23.0, under More → Post Quantum |
| Vizor | An optional "Post-quantum vault". Since 0.0.69 it also works with a Keystone hardware wallet |
| Zkool | Since 6.40.1, on mobile and desktop |
| Noir Wallet | Since 2.2.0, a Chrome extension. It calls these funds "Quantum-Safe" |
| Zafu | Since 29.13.0, a Chrome extension |
| Keystone 3 | Firmware 4.0.6 supports NU8, the upgrade that added Bonsai. Use it with Vizor |
| zipherd | Since 0.3.0. A server wallet for people running their own infrastructure, made by the same team as ZecBlock |

Zafu also works with Zigner, an app that turns a spare Android phone into an offline signer. Zigner's developers call its Bonsai signing research code and say not to protect anything of value with it.

Zingo can pay a `tu1` address but can't receive on one yet.

Ledger devices can't sign Bonsai spends yet. Vizor says it will add its vault for Ledger once Ledger releases the firmware.

For any other wallet, or for an exchange, check its own release notes. A wallet can keep working after NU8 without being able to create or pay a `tu1` address.

## Check whether your address has an exposed public key

Open `https://zecblock.com/address/<your address>`. If a `t1` or `t3` address has any outgoing transaction, treat its key as public. The [exposed addresses list](https://zecblock.com/quantum/exposed) ranks the largest ones.

With the API, look at `totalSentZat`:

```bash
curl 'https://api.zecblock.com/v1/addresses/t1NmC7gUohcZawJEP7rZzSuqdPA5N7XQsUp?limit=1'
```

Trimmed; the response wraps this in `data`, as does the next one:

```json
{
  "address": "t1NmC7gUohcZawJEP7rZzSuqdPA5N7XQsUp",
  "balanceZat": "134100000",
  "totalReceivedZat": "134100000",
  "totalSentZat": "0",
  "txCount": 2
}
```

Zero sent means this address has never revealed its key by spending. Above zero means the key is on chain.

There is one rarer case: the same public key can appear directly in an old-style output without the address ever spending. ZecBlock's exposed list covers both. To test one address, ask for the first entry after your address with its last character removed:

```bash
curl 'https://api.zecblock.com/v1/transparent/exposed?sort=address&limit=1&cursor=t1gsBrGZGMyDGZw2icGnMpVBuEGVWip5kH'
```

```json
{
  "addresses": [
    {
      "address": "t1gsBrGZGMyDGZw2icGnMpVBuEGVWip5kH8",
      "balance": 54039895158100,
      "script_type": "pubkeyhash",
      "exposure_reason": "spent",
      "label": "Binance Cold Wallet"
    }
  ]
}
```

If the address that comes back is exactly yours, its key is exposed. If a different one comes back, yours isn't on the list. The list only holds addresses with a balance above zero.

This only knows what is on chain. If you gave the public key to a co-signer or a service, it can't tell. Looking up several of your addresses from one connection also shows the server they may belong together.

## Move the ZEC, step by step

1. Update the wallet from its official site or store, and confirm your seed backup works.
2. Create the post-quantum address in the wallet. On mainnet it starts with `tu1`. A `tutest1` address is for testnet.
3. Send a small amount first, then look the address up on ZecBlock. The page should show the payment.
4. Send the rest. Empty the old address completely, and check that change isn't going back to it.
5. Stop using the old address and give payers the new one. Anything sent to the old address later is exposed again.

Some `tu1` addresses also contain a shielded receiver. A sender that supports both should pay the shielded one first, under ZIP 273, so the ZEC may arrive in Ironwood and not appear on the public address page. Check your wallet's balance before assuming a payment is lost.

## What it costs to spend later

Bonsai signatures are large: 7,812 bytes. One ordinary Bonsai input counts as 10 logical actions under ZIP 317's fee rule, so it adds 10,000 zatoshis (0.0001 ZEC) at the standard 1,000 per action. Many small deposits mean many inputs, so combining them costs more.

Each Bonsai key also has a signing limit, 2,097,152 signatures for an ordinary wallet key. Personal use won't come near it. ZecBlock shows the observed count on each Bonsai address page.

## What not to do

- Don't type your seed phrase into a "quantum migration" site. Moving is an ordinary payment made inside your wallet.
- Don't move shielded ZEC to Bonsai without thinking about privacy. The amount leaving the pool and the new balance are public permanently.
- Don't withdraw from an exchange to `tu1` until it says it supports that.
- Don't treat Bonsai as beyond doubt. It is new, and on December 23, 2026 its own README said parts of it still require review.
- Don't leave ZEC in Sapling or Orchard. Recovery for those notes is planned but not live, and Sapling withdrawals [may be paused on January 12](https://forum.zcashcommunity.com/t/60414).
