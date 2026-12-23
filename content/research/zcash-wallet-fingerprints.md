---
title: "Can a Zcash transaction reveal which wallet made it?"
summary: "It can hint at it. Expiry height, lock time, fee and action count are public even when a payment is shielded. They show software patterns, never a person's identity."
reviewed: "2026-12-23"
releaseAt: "2027-01-27"
category: "privacy"
sources:
  - label: "ZecBlock wallet patterns page"
    url: "https://zecblock.com/privacy/wallets"
  - label: "ZecBlock API: GET /v1/privacy/wallet-fingerprints"
    url: "https://api.zecblock.com/v1/privacy/wallet-fingerprints?period=30d"
  - label: "ZIP 2009: Reduce Marginal Fee to 1000 Zatoshis (privacy implications)"
    url: "https://zips.z.cash/zip-2009"
  - label: "ZIP 318: Orchard to Ironwood migration (draft)"
    url: "https://zips.z.cash/zip-0318"
  - label: "Transaction 60f6ee5a…a105"
    url: "https://zecblock.com/tx/60f6ee5a4270d5f5d1b48f894c08eafc97d1459e3397b561dfb9444a22aea105"
tags: ["privacy", "shielded", "developers"]
related: ["zcash-transaction-fee", "zcash-round-trip-amount-linking", "zcash-common-amounts-anonymity", "what-can-a-zcash-explorer-see"]
---

It can hint at the software. A shielded transaction hides the sender, recipient and amount, but it still carries a few public settings that the wallet chose, and some wallets choose differently from others. It can't tell you who sent it.

Most transactions look alike. Of 74,677 shielded transactions in the 30 days to December 23, 2026, at least 57,968, or 78%, fit one expiry pattern that comes from a widely used software library.

## Which settings are public?

Take [a fully shielded payment](https://zecblock.com/tx/60f6ee5a4270d5f5d1b48f894c08eafc97d1459e3397b561dfb9444a22aea105):

```bash
curl 'https://api.zecblock.com/v1/transactions/60f6ee5a4270d5f5d1b48f894c08eafc97d1459e3397b561dfb9444a22aea105'
```

Trimmed; the response wraps this in `data`:

```json
{
  "blockHeight": "3701039",
  "version": 6,
  "locktime": "0",
  "expiryHeight": 3701156,
  "feeZat": "2000",
  "ironwoodActions": 2
}
```

| Setting | What it is | Why it differs |
|---|---|---|
| Expiry height | The block after which the transaction is no longer valid | Each wallet adds its own margin |
| Lock time | The earliest block or time it can be mined | Most wallets write 0, a few write a block height |
| Fee | Zatoshis paid (100,000,000 to 1 ZEC) | Old and new fee rules, or a custom choice |
| Action count | How many shielded actions it has | Padding and coin selection |
| Version | Transaction format | Older software uses an older format |

This one was mined 117 blocks before its expiry. That fits a wallet that adds 120 blocks and then waits about three blocks to be mined.

## The big group and the small ones

ZecBlock compares recent transactions with known defaults:

```bash
curl 'https://api.zecblock.com/v1/privacy/wallet-fingerprints?period=30d'
```

Expiry gives the clearest result. These are matches at 17:36 UTC on December 23, 2026. "Blocks left" is the distance between the block that mined the transaction and its expiry.

| Pattern | Transactions |
|---|---|
| 106 to 120 blocks left, shielding or deshielding | 37,539 |
| 106 to 120 blocks left, payment inside Ironwood (the newest shielded pool) | 19,909 |
| 106 to 120 blocks left, moving between Orchard and Ironwood | 520 |
| More than 20,000 blocks left and at least six Orchard actions, as in automated migration | 177 |
| 46 to 60 blocks left, lock time 0, Orchard or Ironwood | 34 |
| 16 to 20 blocks left, Orchard only | 9 |

The first three rows are the 78%. They fit the library's default of 120 blocks. ZODL and Vizor are likely members of that group, but we infer that from the chain and haven't confirmed each version's setting.

That is good for their users, since a transaction in a group of tens of thousands says little about its sender.

The small groups are the opposite. Someone who already knows one of your transactions has a much shorter list to search for the others if it matches a pattern seen 34 times in a month. Those two rows have extra conditions, so they don't count every transaction with a 20 or 60 block margin.

The 74,677 covers the 30 days up to the request, and only transactions that paid a fee. Counts for whole calendar days will differ a little.

## Why a match is not an identification

The names attached to these patterns come from reading wallet source code and observing transactions. The match itself only says "this looks like that default".

Different wallets share defaults, so the largest group can't be separated by expiry alone. An update can move a wallet from one group to another overnight. And anyone can copy a setting: a script can use any expiry it likes.

Expiry is also measured indirectly. We see the distance from the block it was mined in, not the wallet's setting, and a long wait makes the margin look shorter.

So "consistent with wallet X" is the right phrase, and "sent with wallet X" isn't. Don't use these patterns to accuse anyone or to decide whether to accept a payment.

The rows in the API can overlap, so don't add up everything it returns and call the result a market share.

## Does the fee give away the wallet?

It can put you in a smaller group for a while. The standard fee fell from 5,000 to 1,000 zatoshis per action in November 2026, and wallets updated at different times.

Look at the simplest shielded payments on December 22: 9,166 bytes, two Ironwood actions, no Orchard or Sapling part. There were 505, and this query groups them by fee. It runs in [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace.

```sql
SELECT fees, count(*) AS txs
FROM transactions
WHERE timestamp >= 1797897600 AND timestamp < 1797984000
  AND bytes = 9166 AND ironwood_actions = 2
  AND orchard_actions = 0 AND NOT sapling
GROUP BY 1 ORDER BY 2 DESC
```

| Fee, zatoshis | Transactions |
|---|---|
| 2,000 (new standard) | 427 |
| 10,000 (old standard) | 71 |
| 2,400 | 7 |

Those 505 payments should look much the same. The fee splits them into groups, and the last one has only seven members.

ZIP 2009, which lowered the fee, warned about this and asked wallets to switch at the same block. Any wallet can be out of date or have a custom setting, so the fee narrows the list without naming the wallet.

## What can you do about it?

If you use a wallet, keep it updated and leave the fee and expiry alone. A clever custom setting usually makes you easier to spot.

If you build a wallet, copy the common choices:

- Use the shared library's expiry default unless you have a strong reason not to.
- Set lock time to 0 when you don't need it.
- Pay the exact standard fee, calculated from the actions.
- Move to new defaults soon after a network upgrade, because stragglers stand out most at that point.

Then make a transaction on mainnet and compare its public fields with a few recent ones. If yours can be picked out by eye, so can your users'.

## What matters more than this

For most people, amounts and transparent addresses give away far more. A deposit and a withdrawal of the same unusual amount can be linked within minutes, whichever wallet made them. Fix that first.

Network traffic is outside all of this. Whoever runs the server your wallet talks to may see your network address and the time you sent a payment. None of that is on the chain.

The current patterns are on [zecblock.com/privacy/wallets](https://zecblock.com/privacy/wallets).
