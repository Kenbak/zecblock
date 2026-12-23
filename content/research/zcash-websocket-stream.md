---
title: "How do I stream new Zcash blocks and pending transactions?"
summary: "Connect a WebSocket client to wss://api.zecblock.com. You get new_block, mempool_tx and mempool_removed events with no key. After a disconnect, fill the gap from the REST API."
reviewed: "2026-12-23"
releaseAt: "2027-01-12"
category: "developers"
sources:
  - label: "WebSocket events and limits"
    url: "https://zecblock.com/docs#websocket"
  - label: "Zcash blocks"
    url: "https://zecblock.com/blocks"
  - label: "Zcash mempool"
    url: "https://zecblock.com/mempool"
tags: ["developers","network"]
related: ["latest-zcash-block","query-zcash-mempool","zcash-grpc-without-api-key"]
---


Connect a WebSocket client to `wss://api.zecblock.com`. Events start arriving straight away, with no key and nothing to subscribe to.

There are four event types.

| `type` | When it arrives | What's in `data` |
|---|---|---|
| `chain_tip` | Once, when you connect | Height, hash and timestamp of the latest block |
| `new_block` | A block is found | Height and hash, usually with the full block record |
| `mempool_tx` | A transaction starts waiting | `txid`, usually with size and type details |
| `mempool_removed` | A transaction leaves the mempool | `txid` and `reason`, either `mined` or `invalidated` |

## What does a working client look like?

This runs in Node.js 22 or later with no packages.

```js
const blocks = new Map()
const pending = new Set()

function rememberBlock(message) {
  const { hash, height } = message.data ?? {}
  if (!hash || height == null) return
  blocks.set(hash, { ...blocks.get(hash), ...message.data, height: Number(height) })
}

const ws = new WebSocket('wss://api.zecblock.com')

ws.onmessage = event => {
  const message = JSON.parse(event.data)
  if (['chain_tip', 'new_block'].includes(message.type)) rememberBlock(message)
  if (message.type === 'mempool_tx') pending.add(message.data.txid)
  if (message.type === 'mempool_removed') pending.delete(message.data.txid)
  console.log(message.type, message.data.height ?? message.data.txid)
}
```

Within a minute or so you should see lines like these.

```text
chain_tip 3707763
mempool_tx c846d49f67a2efa7cede4aad338d986e751ecf87f5266d30d71589fc592aeecb
new_block 3707764
mempool_removed c846d49f67a2efa7cede4aad338d986e751ecf87f5266d30d71589fc592aeecb
```

Use it from a server or a script. Browser pages on other sites are refused, so a web dashboard needs its own backend to pass the events along.

## Why do some block events have missing fields?

ZecBlock announces a block as soon as its node has it, sometimes before the block is indexed. That first message can hold only the height and hash, and a full one follows.

The code above merges messages by hash, so a short one never erases details you already have. It also converts the height, which can arrive as text or as a number. Show a missing transaction count as unknown, not as 0.

## Can I trust the fee in mempool_tx?

Not when it's 0. The node often doesn't report a fee for a waiting transaction, and the event then says 0. One transaction we followed showed `"fee": 0` in the stream and had paid 10,000 zatoshis.

Read `feeZat` from `/v1/transactions/:txid` once it's mined.

## How do I catch up after a disconnect?

Events you miss aren't sent again. When you reconnect, ask the REST API for recent blocks.

```bash
curl 'https://api.zecblock.com/v1/blocks?limit=2'
```

The newest block comes first. This is trimmed to the two fields you need.

```json
{
  "data": [
    {"height": "3707763", "hash": "0000000000922662241e974e4b365c8437440f5479c14d2df4763ba733b13806"},
    {"height": "3707762", "hash": "0000000001383ea6cc5097f988a4a803548fc6571213d85e51e8b3e421009ea6"}
  ]
}
```

Look for the last hash you saved. Everything above it is new to you. If it isn't there, raise `limit` or follow `meta.page.nextCursor` to older blocks until you find it.

If a height you saved now has a different hash, the network replaced that block. Drop yours and keep going back until the hashes agree.

For transactions you were tracking, check each one with `/v1/mempool/:txid` and `/v1/transactions/:txid`. You can't rebuild every arrival you missed.

## What are the connection limits?

You can open 10 new connections a minute per IP address and keep 50 open. Share one connection across your app, and wait longer after each failed attempt.

ZecBlock sends a ping every 30 seconds and drops clients that don't answer. Most WebSocket libraries reply for you.
