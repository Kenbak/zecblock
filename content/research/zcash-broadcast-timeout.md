---
title: "Zcash broadcast returned 502 or 504: should I resend?"
summary: "Don't sign a new payment yet. A 502 or 504 means the result is unknown, and the first transaction may still confirm. Look up its ID, then resend the same signed bytes if needed."
reviewed: "2026-12-23"
releaseAt: "2026-12-24"
category: "developers"
sources:
  - label: "Broadcast a signed Zcash transaction"
    url: "https://zecblock.com/tools/broadcast"
  - label: "ZecBlock REST API"
    url: "https://zecblock.com/docs"
  - label: "ZIP 203: Transaction expiry"
    url: "https://zips.z.cash/zip-0203"
tags: ["developers","wallets","network"]
related: ["where-is-my-zcash-transaction","decode-raw-zcash-transaction","zcash-transaction-fee"]
---


Don't create a new payment yet. A 502 or 504 means nobody knows whether the network accepted your transaction. If it did and you sign a second one, both can confirm and you pay twice.

Sending the same signed transaction again is safe. It has the same ID, so it can only confirm once.

## What should I do right after a timeout?

1. Keep the transaction ID and the signed hex. Your wallet knows the ID before it sends.
2. Look the ID up in the mempool and on the chain.
3. If either has it, stop. It was sent.
4. If neither has it, wait for a block or two and look again.
5. Still nothing? Send the same signed hex again.

## How do I check whether it went through?

These are the two lookups.

```bash
curl 'https://api.zecblock.com/v1/mempool/YOUR_TXID'
curl 'https://api.zecblock.com/v1/transactions/YOUR_TXID'
```

In the first, `inMempool: true` means it's waiting for a block. The second returns 404 until a block includes it, and then looks like this example. Trimmed; the response wraps this in `data`.

```json
{
  "txid": "50be47c731c57093c7b5768907c7419dddf46bcd213699f6e909581349611731",
  "status": "confirmed",
  "blockHeight": "3695008",
  "isCanonical": true
}
```

Both can miss for a moment while a new block is being indexed. That's why one miss isn't enough to act on. You can also paste the ID into [ZecBlock](https://zecblock.com/).

## What do the ZecBlock broadcast errors mean?

A broadcast is a POST with the signed hex in `rawTx`.

```bash
curl -X POST 'https://api.zecblock.com/v1/transactions/broadcast' \
  -H 'content-type: application/json' \
  -d '{"rawTx": "YOUR_SIGNED_HEX"}'
```

On success you get the `txid`. On failure, `code` tells you which case you're in.

| HTTP status | `code` | Was it sent? | What to do |
|---|---|---|---|
| 409 | `already-in-mempool` | Yes | Follow the original ID |
| 409 | `already-mined` | Yes | Check its confirmations |
| 502 or 504 | `broadcast-unconfirmed` | Unknown | Look it up before anything else |
| 400 | See below | Refused | Fix the cause |
| 403, 413, 429 | Varies | Not by this request | Fix access or size, or wait and retry |

A 502 means the node gave no clear answer. A 504 means the API stopped waiting for one. Treat a dropped connection or a timeout in your own code the same way.

## Why was my transaction refused with a 400?

| `code` | Cause |
|---|---|
| `malformed` | The hex isn't a complete transaction |
| `expired` | The chain has passed its expiry height |
| `wrong-consensus-branch-id` | It was signed for a different network upgrade, often by an outdated wallet |
| `inputs-spent` | Another transaction already spent one of its inputs |
| `inputs-not-found` | The node doesn't know an input, or it's already spent |
| `fee-too-low` | The fee is below what the node accepts |
| `rejected` | The node refused it for another reason |

Be careful with `inputs-spent` after an earlier timeout. The transaction that spent the input may be your own first attempt or an earlier payment, so find it before you build another.

For `fee-too-low`, the standard is 1,000 zatoshis for each logical action, with a minimum of 2,000. Zakura nodes accept 400 for each action, with a minimum of 800, but not every node runs Zakura.

## When is it safe to sign a replacement?

There are two safe cases.

The first is after the original expires. Once the chain is past its expiry height and the transaction isn't in a block, it can't confirm any more. Allow a few extra blocks in case the newest ones get replaced. The [decoder](https://zecblock.com/tools/decode) shows the expiry height. Some transactions don't have one, and those never expire.

The second is when the replacement spends one of the same inputs as the original. Only one of them can then confirm. Most wallets don't let you choose this, so waiting for expiry is the simpler route.
