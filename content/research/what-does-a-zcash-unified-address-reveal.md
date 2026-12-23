---
title: "What does a Zcash unified address (u1) reveal?"
summary: "A u1 address reveals which receiver types it contains, including any transparent address inside. It does not reveal a shielded balance, history or who has paid it."
reviewed: "2026-12-23"
releaseAt: "2026-12-23"
category: "privacy"
sources:
  - label: "ZIP 316: Unified Addresses and Unified Viewing Keys"
    url: "https://zips.z.cash/zip-0316"
  - label: "ZIP 258: NU6.3 and the Ironwood pool"
    url: "https://zips.z.cash/zip-0258"
  - label: "ZecBlock's published donation address: its transparent receiver"
    url: "https://zecblock.com/address/t1bCZ3oqG6318WeMDcmuMxzja4HihTTwqjq"
tags: ["privacy", "shielded", "developers"]
related: ["what-can-a-zcash-explorer-see", "decrypt-zcash-memo", "zcash-round-trip-amount-linking"]
---

A `u1` address reveals the receivers packed inside it, and nothing about the shielded money behind them. Anyone can decode it and see whether it accepts Orchard, Sapling or transparent payments.

The part to watch is the transparent one. If the address contains a transparent receiver, that receiver is an ordinary `t` address with a public balance and history.

## What is inside a u1 address

A unified address is a bundle. One string can hold several receivers for the same account, and the sender's wallet picks the best one it supports. ZIP 316 sets the order: Orchard first, then Sapling, with ordinary transparent addresses last.

| Receiver inside | What anyone can look up |
|---|---|
| Orchard | Nothing. No balance, no history |
| Sapling | Nothing. No balance, no history |
| Transparent | Balance, every payment in and out, and the times |

Ironwood, Zcash's newest shielded pool, has no receiver type of its own. It uses the Orchard protocol, so an address with an Orchard receiver can be paid in Ironwood by a wallet that supports it.

The string looks random, so you can't tell by eye what it holds. Decoding it needs no key.

## Look one up

Paste a unified address in the search box on ZecBlock, and the page at `zecblock.com/address/<u1…>` lists its receivers.

The decoding runs in your browser, but the address itself is part of the page's web address, so looking it up tells the site which address you asked about. For an address you haven't published, decode it in your own wallet or with a local ZIP 316 library.

ZecBlock's donation address makes a fair example because it is already public. This is what it contains:

```json
{
  "network": "mainnet",
  "has_transparent": true,
  "has_sapling": true,
  "has_orchard": true,
  "transparent_address": "t1bCZ3oqG6318WeMDcmuMxzja4HihTTwqjq"
}
```

The API doesn't decode receivers. Ask it about the same address:

```bash
curl 'https://api.zecblock.com/v1/addresses/u1fh3kwyl9hq9q907rx9j8mdy2r7gz4xh0y4yt63dxykk2856gr0238vxsegemyfu8s5a77ycq72tcnzkxa75ykjtcn6wp2w9rtuu3ssdzpe2fyghl8wlk3vh6f67304xe4lrxtvywtudy5t434zc07u6mh27ekufx7ssr55l8875z7f4k76c3tk23s3jzf8rxdlkequlta8lwsv09gxm'
```

Trimmed; the response wraps this in `data`, as does the next one:

```json
{
  "type": "unified",
  "balance": null,
  "transactions": []
}
```

The balance is `null`, not zero. An empty `transactions` list here means "not visible", not "never used". The full response also carries a note saying the receivers can't be inferred from the address. That is only true of the balance and history: as the decoded example shows, the receivers can be read by anyone.

## Follow the transparent receiver

Now ask about the `t1` address that came out of it:

```bash
curl 'https://api.zecblock.com/v1/addresses/t1bCZ3oqG6318WeMDcmuMxzja4HihTTwqjq?limit=1'
```

```json
{
  "balanceZat": "0",
  "totalReceivedZat": "215363798",
  "totalSentZat": "215363798",
  "txCount": 12
}
```

As of December 23, 2026, that receiver had taken in 2.15363798 ZEC over its life, sent all of it on, and appeared in 12 transactions. The full response also gives dates and the first funding transaction.

What went to the Sapling and Orchard receivers of the same unified address is unknown to everyone without the viewing key. It could be nothing or a great deal. So the transparent balance isn't the balance of the unified address.

## Can two unified addresses be linked?

An outsider can't link them through the shielded receivers. A wallet can hand out many different addresses for one account, and they are designed so that nobody can tell they belong together.

A shared transparent receiver is different. Anyone can see that both addresses contain the same `t` address, and every payment to it is public.

Reusing an address also links activity outside the chain. If you post one unified address on your website and give the same one to a shop, those two can compare notes.

## What to give out

To receive in private, use a unified address with no transparent receiver, if your wallet lets you make one. Many wallets call this a "shielded" address.

To be paid by an exchange that only supports `t` addresses, give it a transparent address made for that purpose. The payment will be public either way, and a separate address keeps it out of the one you share with other people.

Before you publish an address, decode it and check whether a `t` address is inside.

## An address is not a viewing key

An address lets people pay you. A unified full viewing key, which starts with `uview`, lets its holder see the account's transactions, both incoming and outgoing. Neither can spend.

If a site or support agent asks for your address to "check your shielded balance", the address won't be enough, and the next request is likely to be for the viewing key. Handing that over gives them your account's history.
