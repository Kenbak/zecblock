---
title: "Where is my Zcash transaction?"
summary: "Search the transaction ID on ZecBlock. It will be in a block, waiting in the mempool, queued at a Zero Indexer hub, or not found because it expired or was never sent."
reviewed: "2026-12-23"
releaseAt: "2026-12-24"
category: "network"
sources:
  - label: "ZecBlock search"
    url: "https://zecblock.com/"
  - label: "Example of a confirmed shielded transaction"
    url: "https://zecblock.com/tx/d00fe6a72e01f3bcce20aef27194ffb1df3c8091739549aab606eae959c816cf"
  - label: "Zcash mempool"
    url: "https://zecblock.com/mempool"
  - label: "ZecBlock measured confirmation waits (API)"
    url: "https://api.zecblock.com/v1/mempool/waits"
  - label: "Zero Indexer endpoints"
    url: "https://zecblock.com/network/attestations"
  - label: "ZecBlock REST API"
    url: "https://zecblock.com/docs"
tags: ["wallets","network","shielded"]
related: ["how-many-zcash-confirmations-are-needed","zcash-broadcast-timeout","query-zcash-mempool","zcash-transaction-fee"]
---


Copy the transaction ID from your wallet and search for it on [ZecBlock](https://zecblock.com/). The page will say whether it's confirmed, pending or not found. What to do next depends on which one you see.

1. Confirmed means it's in a block and the ZEC has moved. If the recipient can't see it, their wallet probably hasn't finished syncing.
2. Pending means the network has it. Wait for the next block or two.
3. Queued at a hub means your wallet sent it through a service that publishes in batches. Wait for the next batch, up to about 25 minutes.
4. Not found usually means it was never sent, or it expired. Open your wallet and look at its status before you send again.
5. Don't send a second payment while the first might still confirm. You could pay twice.

The ID, or txid, is 64 letters and numbers. Wallets often shorten it on screen, so use the copy button in the transaction details.

## How long should a Zcash transaction take?

Usually under two minutes. Between December 18 and December 23, 2026 (UTC), ZecBlock's nodes timed 28,772 transactions from arrival to block. Half were in a block within 31 seconds, and 90% within 77 seconds.

That clock starts when the transaction reaches the network. Your wallet may first spend time building the proof for a shielded payment.

## Why does ZecBlock say my transaction wasn't found?

There are four common reasons.

Your wallet may not have sent it. It can create a transaction, show it in your history and then fail to reach a server. Reopen the wallet and let it sync.

It may have expired. Most wallets set an expiry height, and once the chain passes that block, no miner can include the transaction. The ZEC never left your wallet, which should show it as spendable again after syncing.

The fee may be too low. The standard is 1,000 zatoshis for each logical action (roughly, each input or output), with a minimum of 2,000. Nodes running Zakura accept 400 for each action, with a minimum of 800, but not every node runs Zakura. Nodes can refuse a transaction that pays less than they accept.

You may be on the wrong network. A testnet transaction won't appear on the mainnet site.

## Why is my transaction queued outside the mempool?

Some wallets send transfers into Zcash's shielded pools through a Zero Indexer, a relay whose hub collects transactions and publishes them together every 60 blocks. Until then no node has yours, so only the hub can say it's waiting.

ZecBlock's transaction page asks the hub for you. Developers can call `https://api.zecblock.com/v1/hub/queue/:txid`, which returns `queued` and the expected `nextFlushHeight`.

## How do I check a transaction with the API?

Start with the confirmed lookup. Here is [a fully shielded example](https://zecblock.com/tx/d00fe6a72e01f3bcce20aef27194ffb1df3c8091739549aab606eae959c816cf).

```bash
curl 'https://api.zecblock.com/v1/transactions/d00fe6a72e01f3bcce20aef27194ffb1df3c8091739549aab606eae959c816cf'
```

Trimmed; the response wraps this in `data`.

```json
{
  "status": "confirmed",
  "blockHeight": "3690021",
  "confirmations": 17748,
  "expiryHeight": 3690140,
  "confirmationWait": {"status": "measured", "seconds": 27, "blocks": 2}
}
```

This one waited 27 seconds. It would have expired after block 3,690,140, 119 blocks later than the one that included it.

A 404 means it isn't in an indexed block. Try `https://api.zecblock.com/v1/mempool/:txid` next, with the ID in lowercase, and read `inMempool`. If that's false, try the hub route.

A transaction can move from the mempool to a block between two calls. If everything misses, run the first lookup again after a minute.

## What if a confirmed transaction disappears?

Occasionally the network replaces its newest block with a competing one. A transaction from the old block then shows as `stale`. It normally returns to the mempool and confirms again under the same ID, so keep checking that ID.

## Can the recipient use the ID as proof?

It proves the transaction is in a block. For a shielded payment it doesn't show the recipient or the amount, because both are encrypted. Share the ID privately, since anyone who has it can look up the public parts.
