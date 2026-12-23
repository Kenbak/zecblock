---
title: "What is the current Zcash block height?"
summary: "Open zecblock.com/blocks and read the top row, or call /v1/blocks?limit=1. A new block arrives about every 25 seconds, so save the hash along with the height."
reviewed: "2026-12-23"
releaseAt: "2026-12-24"
category: "developers"
featured: true
sources:
  - label: "Zcash blocks"
    url: "https://zecblock.com/blocks"
  - label: "ZecBlock REST API"
    url: "https://zecblock.com/docs"
  - label: "Zcash block 3,707,750"
    url: "https://zecblock.com/block/3707750"
tags: ["developers","network"]
related: ["zcash-websocket-stream","zcash-block-time-after-nu7","zcash-reorgs-orphans-and-observer-blocks"]
---


The current Zcash block height is the number in the top row of the [ZecBlock blocks list](https://zecblock.com/blocks). It goes up by one about every 25 seconds, so any number written in an article is out of date before you read it.

The height is how many blocks have been added since the first one, which was block 0. Wallets use it to know how far they have synced. If your wallet shows a lower height than the blocks list, it's still catching up.

## How do I get the latest Zcash block from an API?

Ask ZecBlock for one block. No key is needed.

```bash
curl 'https://api.zecblock.com/v1/blocks?limit=1'
```

A trimmed response looks like this.

```json
{
  "data": [
    {
      "height": "3707750",
      "hash": "00000000011e91c54175369a1d5a7a9bf7923d601c462e214fe282fc5fcaa413",
      "timestamp": "1798047325",
      "transaction_count": 1,
      "total_fees": "0",
      "miner_pool": "ViaBTC"
    }
  ]
}
```

`data` is a list even when you ask for one block. The height is a string, so convert it to a number before you compare it. Keep the hash as text, because its leading zeros matter.

This block holds one transaction, the coinbase, which pays the miner. With no other transactions there were no fees to collect. Empty blocks like this are common at 25-second spacing.

If you only need the number, `https://api.zecblock.com/v1/network/info` returns just the height.

For the node's own view, `/v1/network/blockchain-info` gives `blocks` and `bestblockhash`. The node can be a moment ahead of the blocks list, because each block has to be indexed first.

## How often should I check for a new block?

The target has been 25 seconds since NU7, the network upgrade that shortened it from 75. Real gaps vary a lot. Two blocks can arrive seconds apart, and sometimes none comes for a minute or more.

Checking every 10 to 15 seconds is enough for a counter. If you need to react to each block, use the [WebSocket feed](https://zecblock.com/docs#websocket) at `wss://api.zecblock.com` instead of polling faster.

If a request fails, keep showing the last height you had. Falling back to zero makes a short outage look like the chain restarted.

## How do I know I didn't miss a block?

Every block names its parent. Request the new block by height and compare its `previous_block_hash` with the hash you saved last time.

```bash
curl 'https://api.zecblock.com/v1/blocks/3707750'
```

```json
{
  "height": "3707750",
  "previous_block_hash": "00000000011c47eb5e467d8fcc03c17d5adfdd007e7ea8d988e0aafd2ca61aa8"
}
```

That value is the hash of block 3,707,749. If it's the one you saved, you have both blocks in order.

If the height jumped by more than one, fetch the blocks in between and check each link the same way.

## Can the latest block change?

Yes. Two miners sometimes find a block at the same height, and the network settles on one of them. The other becomes an orphan. Your saved height is still right, but the hash at that height is now different.

This is why it helps to store the hash. When a parent doesn't match, step back one block at a time until your saved hash agrees with the chain, then replace everything after it.
