---
title: "What can a Zcash block explorer see in a shielded transaction?"
summary: "For a payment inside one shielded pool, an explorer sees its time, size, fee and action count. It cannot see the addresses, the memo or the amount."
reviewed: "2026-12-23"
releaseAt: "2026-12-23"
category: "privacy"
featured: true
sources:
  - label: "Transaction da53506e…5093 (fully shielded)"
    url: "https://zecblock.com/tx/da53506e54c42ab2c388d18642481ef378a966d1aae474248f1e47c631c25093"
  - label: "Transaction 3d61a65a…e85b (shielding)"
    url: "https://zecblock.com/tx/3d61a65a48e34bb8065d46ecbdda4e1d86a4b6ed24e3e4107096ec7b88d8e85b"
  - label: "Transaction 5fb466a6…f4a3 (deshielding)"
    url: "https://zecblock.com/tx/5fb466a61cfd8de1587bb6e87f424df553dc9ee9dd08591503048bb1cd04f4a3"
  - label: "ZecBlock REST API reference"
    url: "https://zecblock.com/docs"
tags: ["privacy", "shielded", "developers"]
related: ["zcash-hidden-amounts-are-not-zero", "what-does-a-zcash-unified-address-reveal", "zcash-round-trip-amount-linking", "decrypt-zcash-memo"]
---

For a payment inside one shielded pool, a block explorer can see that the transaction exists, when it was mined, how big it is, what fee it paid and how many shielded actions it contains. It can't see the sending address, the receiving address, the memo or the amount.

That changes as soon as a transaction touches a transparent address. The transparent side is as public as Bitcoin, and so is the total crossing between it and the pool.

## Three kinds of transaction, three levels of exposure

| | Fully shielded | Shielding | Deshielding |
|---|---|---|---|
| Sending address | Hidden | Transparent address visible | Hidden |
| Receiving address | Hidden | Hidden | Transparent address visible |
| Amount | Hidden | Amount entering the pool visible | Amount leaving the pool visible |
| Memo | Encrypted | Encrypted | Encrypted, for any shielded output |
| Fee, size, time | Visible | Visible | Visible |
| Expiry height, lock time | Visible | Visible | Visible |

There is a fourth case, moving between pools, such as from Orchard to Ironwood, the newest one. No address appears, but each pool's balance change does, so the amount is public.

A visible address isn't a name. The chain never says who owns it.

## What a fully shielded payment looks like

Open [transaction da53506e…5093](https://zecblock.com/tx/da53506e54c42ab2c388d18642481ef378a966d1aae474248f1e47c631c25093), or fetch it:

```bash
curl 'https://api.zecblock.com/v1/transactions/da53506e54c42ab2c388d18642481ef378a966d1aae474248f1e47c631c25093'
```

Trimmed; the response wraps this in `data`, as do the ones below:

```json
{
  "blockHeight": "3705223",
  "blockTime": "1797983495",
  "size": 9166,
  "version": 6,
  "locktime": "0",
  "expiryHeight": 3705341,
  "valueBalanceIronwoodZat": "2000",
  "feeZat": "2000",
  "totalInputZat": "0",
  "totalOutputZat": "0",
  "ironwoodActions": 2,
  "inputs": [],
  "outputs": []
}
```

No field holds the payment amount, because the chain doesn't contain it in readable form. `blockTime` is the time the miner wrote in the block header, not the moment the payment was sent.

Three values are easy to misread. `totalInputZat` and `totalOutputZat` are zero because they add up transparent inputs and outputs, and there are none.

`valueBalanceIronwoodZat` is 2,000 zatoshis (0.00002 ZEC) because that is what left the Ironwood pool. All of it was the fee.

`ironwoodActions` doesn't count payments. An action pairs one spend with one output, and either half can be padding. Two actions is the ordinary size for a payment with change.

## What shielding reveals

[Transaction 3d61a65a…e85b](https://zecblock.com/tx/3d61a65a48e34bb8065d46ecbdda4e1d86a4b6ed24e3e4107096ec7b88d8e85b) moves money from a transparent address into Ironwood. The same endpoint now returns an input with its address and value. The address is shortened here:

```json
{
  "valueBalanceIronwoodZat": "-41768608",
  "feeZat": "3000",
  "totalInputZat": "41771608",
  "inputs": [
    { "address": "t1ekixnd…", "value": "41771608" }
  ],
  "outputs": []
}
```

The negative balance means value entered the pool: 0.41768608 ZEC. Everyone can see which address paid it in. Nobody can see which shielded address it went to, or whether it was split between several.

## What deshielding reveals

[Transaction 5fb466a6…f4a3](https://zecblock.com/tx/5fb466a61cfd8de1587bb6e87f424df553dc9ee9dd08591503048bb1cd04f4a3) goes the other way:

```json
{
  "valueBalanceIronwoodZat": "52714539",
  "feeZat": "3000",
  "totalOutputZat": "52711539",
  "inputs": [],
  "outputs": [
    { "address": "t1aEAhf4…", "value": "52711539" }
  ]
}
```

0.52714539 ZEC left Ironwood. The receiving address got 0.52711539 and the remaining 3,000 zatoshis was the fee. The shielded source stays hidden.

It can still be guessed in some cases. If the same unusual amount entered the pool a minute earlier, an observer will suspect the two belong together. Amounts and times on each side of a pool can give away what the pool itself protects.

## What ZecBlock adds to the page

Some things on a transaction page aren't in the transaction.

Address labels, such as an exchange or mining pool name, are ZecBlock's attributions. An address without a label is simply one we haven't identified.

The confirmation wait is the time between ZecBlock's own nodes first hearing about a transaction and receiving its block. Other nodes may have seen it earlier.

Linkage warnings are inferences from public amounts and times. They can be wrong, and they don't show that one person made both transactions.

If you copy this data into your own system, store an encrypted amount as null, never as zero.

## What an explorer could learn about you

Looking up a transaction tells the server that someone at your network address is interested in it. Think about that before searching for your own payments on any website. A node or wallet of your own avoids the question.

To read a payment you were part of, you need a key. A viewing key opens the amounts and memos that belong to that account, and [ZecBlock's decrypt page](https://zecblock.com/decrypt) uses it inside your browser.
