---
title: "Zcash unknown anchor error: why was my transaction rejected?"
summary: "Look up the anchor root. If it is only on an orphaned block, the wallet followed a dead fork and must rewind. If it is canonical, check whether the node that rejected it is synced."
reviewed: "2026-12-23"
releaseAt: "2027-01-20"
category: "developers"
sources:
  - label: "ZecBlock anchor search"
    url: "https://zecblock.com/tools/anchor-search"
  - label: "ZecBlock API: GET /v1/search/anchors/:root"
    url: "https://api.zecblock.com/v1/search/anchors/722953fef4ddb439bd4e8c0008925a7a97ba8b7c4c9e0bf71067320136ff2712"
  - label: "Orphaned block at height 3,704,376"
    url: "https://zecblock.com/block/0000000000c50dc82ccceb4841102ba7cba26f6a7e94d6b907d33d34e95ab995"
  - label: "Zebra source: anchor errors"
    url: "https://github.com/ZcashFoundation/zebra/blob/main/zebra-state/src/error.rs"
  - label: "Zcash protocol specification"
    url: "https://zips.z.cash/protocol/protocol.pdf"
tags: ["developers", "shielded", "wallets"]
related: ["zcash-reorgs-per-1000-blocks", "zcash-wallet-server-sync-status", "zatoshi-float-parsing-bugs"]
---

Search for the anchor root and see which chain it belongs to. If it appears only on an orphaned block, the wallet built its transaction on a fork that lost, and it needs to rewind and rescan. If it is on the canonical chain, the wallet's data is good, and the first thing to check is whether the node that rejected it has caught up.

On Zebra, the error looks like this, with `Sapling`, `Ironwood` or `Sprout` in place of `Orchard` depending on the pool:

```text
unknown Orchard anchor: ...
```

## What an anchor is

Every shielded pool keeps a tree of all the notes ever created in it. To spend a note, a wallet proves that the note is in the tree, and it names the exact state of the tree it used. That state is identified by a 32-byte hash, the anchor.

Nodes accept an anchor only if it matches the tree at the end of some earlier block on their chain. If the block the wallet relied on was replaced in a reorg, and the replacement left the tree in a different state, the anchor no longer exists. The transaction is then rejected however correct the rest of it is.

## Look up an anchor root

Paste the 64-character hex root into [the anchor search tool](https://zecblock.com/tools/anchor-search), or call the API. It checks the Sapling and Orchard pools and Ironwood, Zcash's newest shielded pool, on both canonical and orphaned blocks:

```bash
curl -s 'https://api.zecblock.com/v1/search/anchors/722953fef4ddb439bd4e8c0008925a7a97ba8b7c4c9e0bf71067320136ff2712' \
  | jq '.data'
```

Trimmed; the response wraps this in `data`:

```json
{
  "root": "722953fef4ddb439bd4e8c0008925a7a97ba8b7c4c9e0bf71067320136ff2712",
  "found": true,
  "canonical": [],
  "orphaned": [
    {
      "height": 3704376,
      "hash": "0000000000c50dc82ccceb4841102ba7cba26f6a7e94d6b907d33d34e95ab995",
      "matchedField": "ironwood",
      "chain": "orphaned"
    }
  ],
  "diagnosis": "This anchor root exists ONLY on orphaned fork(s). A wallet referencing this root is stuck on a dead fork and needs to rescan."
}
```

This is the Ironwood root of a block at height 3,704,376 that lost its race. A wallet that synced that block and built a spend on it would have been rejected.

## If the root is only on an orphaned block

Roll the wallet back to a height below the fork, here below 3,704,376, and scan forward again. A complete rescan from the wallet's birthday works too, but takes longer than needed. If this keeps happening, check that the wallet's server is on the right chain.

## If the root is on the canonical chain

Start with the node that received the transaction. If it is behind, or on another fork, it doesn't have that block yet and rejects a valid anchor as unknown. Compare the height in the search result with the node's own tip. If the node is lower, wait for it to catch up or switch to another server, then send again.

If the node is level, look at the other usual causes. The transaction's expiry height may have passed, the note may already be spent, the consensus branch ID may be out of date, or the fee may be below what the node accepts. Each of these produces a different error from the one above.

## If the root is not found

`found` is `false` and both lists are empty. Check these in order:

1. The bytes may be in the wrong order. Libraries differ in how they print these hashes, so reverse the bytes and search again.
2. The root may come from another network, such as testnet, or from the old Sprout pool, which the search doesn't cover.
3. It may be from partway through a block. ZecBlock indexes the tree state at the end of each block.
4. It may be from a fork our nodes never saw.

A malformed value returns HTTP 400 with "expected 64-char hex", which is different from not found.

## One root can match many blocks

A tree changes only when a transaction adds a note to that pool. Quiet pools keep the same root for many blocks in a row. Take the roots of block 3,707,600:

```bash
curl -s 'https://api.zecblock.com/v1/blocks/3707600' \
  | jq '.data | {final_sapling_root, final_orchard_root, final_ironwood_root}'
```

```json
{
  "final_sapling_root": "523bbecf7d664415b8d0f8a7bee7ed71092e5c347634fa2d9a7946076d8860e1",
  "final_orchard_root": "0992187290b3d11ce6cd04a2a57a7395eaa70e0ba8f7811d46e2cb223acc0822",
  "final_ironwood_root": "661f4462d4d5e7eacca8513b7474e1b9dc421b4525f4376e5f76bef1be6ab71a"
}
```

Searching for the Ironwood root returns two blocks, 3,707,599 and 3,707,600. Searching for the Sapling root returns ten, and block 3,707,600 is not one of them, even though that is its root.

The search returns at most ten canonical blocks, and not necessarily the newest. Use it to learn whether a root is canonical. To confirm a particular block, fetch it and compare its root directly.

## Does every reorg break wallets?

Most don't. We took the 50 most recent orphaned blocks in ZecBlock's reorg archive as of December 23, 2026, and 48 had an Ironwood root on record. For 40 of them, the same root also appeared on the canonical chain. Only eight had an Ironwood root that existed nowhere else.

The reason is that competing blocks often add the same shielded notes in the same order, or none at all. The tree then ends up in the same state whichever block wins. Look up the root before you rescan.

## How wallets avoid the problem

Wallets normally choose an anchor several blocks behind the tip. A reorg then has to reach that depth to invalidate it. All but one of the 718 reorgs ZecBlock logged between July 16 and December 23, 2026 replaced a single block, and the other replaced two. An anchor three blocks back would have survived all of them.
