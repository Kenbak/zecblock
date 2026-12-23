---
title: "How do I query the Zcash mempool?"
summary: "Call /v1/mempool for the Zcash transactions waiting for a block, or /v1/mempool/:txid for one of them. The list shows details for up to 50 transactions at a time."
reviewed: "2026-12-23"
releaseAt: "2026-12-23"
category: "developers"
featured: true
sources:
  - label: "Zcash mempool"
    url: "https://zecblock.com/mempool"
  - label: "ZecBlock REST API"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock measured confirmation waits (API)"
    url: "https://api.zecblock.com/v1/mempool/waits"
tags: ["developers","network"]
related: ["where-is-my-zcash-transaction","zcash-websocket-stream","zcash-higher-fee-confirm-faster"]
---


Open the [mempool page](https://zecblock.com/mempool), or call `https://api.zecblock.com/v1/mempool`. Both show the transactions that ZecBlock's node has received and that are still waiting for a block.

Every node keeps its own mempool, so there is no single official list. Two nodes can differ for a few seconds because one heard about a transaction first.

## How do I get pending Zcash transactions with curl?

```bash
curl 'https://api.zecblock.com/v1/mempool'
```

Here is one response with four transactions waiting. Trimmed; the response wraps this in `data`.

```json
{
  "count": 4,
  "showing": 4,
  "transactions": [
    {"type": "shielded", "size": 9166, "vin": 0, "vout": 0, "totalOutput": 0},
    {"type": "transparent", "size": 240, "vin": 1, "vout": 2, "totalOutput": 0.8949975},
    {"type": "transparent", "size": 207, "vin": 1, "vout": 1, "totalOutput": 0.40411324},
    {"type": "mixed", "size": 6192, "vin": 1, "vout": 1, "totalOutput": 82.85460053}
  ],
  "stats": {"total": 4, "shielded": 2, "transparent": 2, "shieldedPercentage": 50}
}
```

Each row also carries the `txid` and the number of actions in each shielded pool. At 25 seconds a block the mempool empties often, so a short or empty list is normal.

## Why do count and showing differ?

`count` is how many transactions the node holds. `showing` is how many have details in this response, which is at most 50. A transaction can also be mined while the details are being fetched, and then its row is missing.

Use `count` to chart how busy the mempool is. If you add up sizes, say how many transactions the sum covers.

## What does the shielded percentage count?

It counts every transaction with a shielded part. In the example, that is the fully shielded one plus the mixed one, so two of four, or 50%. The `shielded` figure in `stats` already includes mixed transactions.

The percentage uses `showing`, not `count`. If `showing` is 0 while `count` is above 0, the 0% only means no details came back, so leave a gap in your chart.

## Does totalOutput include shielded ZEC?

No. It adds up the transparent outputs, in ZEC. The fully shielded transaction above shows 0 because its amount is encrypted.

It isn't the amount paid either. A transparent transaction usually sends change back to the sender, and that change is in the total.

## How long has a transaction been waiting?

Don't use `time` from the list. When the node gives no arrival time, that field is simply the moment ZecBlock built the row.

Look the transaction up by its full ID, in lowercase. This works even when it's outside the 50 rows shown.

```bash
curl 'https://api.zecblock.com/v1/mempool/YOUR_TXID'
```

```json
{
  "inMempool": true,
  "transaction": {
    "type": "transparent",
    "size": 207,
    "firstReceivedAt": "2026-12-23T17:40:11.162Z"
  }
}
```

`firstReceivedAt` is when one of ZecBlock's nodes first received it. For this transaction the list's `time` was seven seconds later. The field is `null` if none of the nodes saw it arrive.

If `inMempool` is false, the transaction may have just been mined. Check `/v1/transactions/:txid` next.

For typical waits, `/v1/mempool/waits` has the measurements ZecBlock collects from its own nodes.

## Can I count new transactions by polling?

Not reliably. You'd count the same transaction on every poll and miss any that arrived and were mined in between. The list is also cached for a few seconds.

To follow arrivals, connect to the [WebSocket feed](https://zecblock.com/docs#websocket) and keep a set of transaction IDs.
