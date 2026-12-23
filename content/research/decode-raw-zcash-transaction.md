---
title: "How do I decode a raw Zcash transaction without sending it?"
summary: "Paste the hex into ZecBlock's decoder, which runs in your browser and never broadcasts it. If you only have a transaction ID, fetch the hex from the API first."
reviewed: "2026-12-23"
releaseAt: "2027-01-08"
category: "developers"
sources:
  - label: "Decode a raw Zcash transaction"
    url: "https://zecblock.com/tools/decode"
  - label: "Example transaction in block 3,690,002"
    url: "https://zecblock.com/tx/1bbea44659a8bd5f6329601f1cca598c060b92e0ad7f04807ac0d0efb4c5b39e"
  - label: "ZecBlock REST API"
    url: "https://zecblock.com/docs"
tags: ["developers","privacy","shielded"]
related: ["zcash-broadcast-timeout","where-is-my-zcash-transaction","zcash-hidden-amounts-are-not-zero"]
---


Paste the hex into [Decode Raw Transaction](https://zecblock.com/tools/decode) and choose Decode Transaction. ZecBlock reads it in your browser. Nothing is uploaded and nothing is broadcast.

If all you have is 64 characters, that's a transaction ID, which is only a fingerprint of the transaction. Raw hex is much longer. A small transparent payment is around 400 characters, and shielded ones run to thousands.

## How do I decode a signed transaction offline?

Open the decoder page, then disconnect from the internet if you want to be sure. Paste the hex and decode it. The page ignores spaces and line breaks.

You'll see the version, the size, the network upgrade it was built for, the expiry height, the transparent inputs and outputs and the number of shielded actions.

Check the amounts and addresses before you broadcast. Check the expiry height too. Once the chain passes it, no block can include the transaction.

A clean decode means the hex is well formed. A node can still reject it, for example because an input is already spent.

## How do I get the raw hex from a transaction ID?

Ask the API for `/raw`. Here is [an example transaction](https://zecblock.com/tx/1bbea44659a8bd5f6329601f1cca598c060b92e0ad7f04807ac0d0efb4c5b39e).

```bash
curl 'https://api.zecblock.com/v1/transactions/1bbea44659a8bd5f6329601f1cca598c060b92e0ad7f04807ac0d0efb4c5b39e/raw'
```

Trimmed; the response wraps this in `data`.

```json
{
  "txid": "1bbea44659a8bd5f6329601f1cca598c060b92e0ad7f04807ac0d0efb4c5b39e",
  "hex": "0600008098b684d89230e142000000008a4e3800..."
}
```

The full hex is 18,400 characters. Two characters make one byte, so the transaction is 9,200 bytes, the same size the decoder reports. If your own numbers don't match, part of the hex was lost when you copied it.

Use `/verbose` in place of `/raw` to get the hex along with the node's own decode.

## Where did the ZEC come from if there are no inputs?

The example has no transparent input and one transparent output. The money came out of Ironwood, Zcash's newest shielded pool. The indexed version of the transaction has the exact figures.

```bash
curl 'https://api.zecblock.com/v1/transactions/1bbea44659a8bd5f6329601f1cca598c060b92e0ad7f04807ac0d0efb4c5b39e'
```

```json
{
  "version": 6,
  "size": 9200,
  "inputCount": 0,
  "outputCount": 1,
  "ironwoodActions": 2,
  "valueBalanceIronwoodZat": "303827",
  "totalOutputZat": "300827",
  "feeZat": "3000"
}
```

A positive value balance means ZEC left the pool. Here 303,827 zatoshis came out, 300,827 went to the transparent address and 3,000 paid the fee. It adds up exactly.

To check another transaction, add up the transparent inputs and the value balance of every pool it uses. Take away the transparent outputs. What remains is the fee, unless a version 7 transaction also removes ZEC from circulation, which `zip233AmountZat` shows.

## Why does the decoder show more inputs and outputs than I expected?

For this transaction the decoder shows two inputs and three outputs. It counts each shielded action as one input and one output, then adds the transparent output.

Those aren't necessarily payments. Each action pairs a spend with an output, and either side can be a dummy added to hide the real number. Shielded amounts, recipients and memos stay encrypted in the decoder.

## Why is the output list empty on a newer transaction?

The transaction may pay a post-quantum address, which starts with `tu1`. NU8, the December 2026 network upgrade, introduced these coins under the name Bonsai. In the `/verbose` decode they appear under `pqvout`, not `vout`. The browser decoder lists them as post-quantum outputs.
