---
title: "How do I decrypt a Zcash memo without sharing my viewing key?"
summary: "Open ZecBlock's decrypt page, enter the transaction ID and your unified full viewing key, and the memo is decrypted in your browser. It reads Orchard and Ironwood memos."
reviewed: "2026-12-23"
releaseAt: "2026-12-23"
category: "privacy"
sources:
  - label: "ZecBlock memo decryption page"
    url: "https://zecblock.com/decrypt"
  - label: "Browser code that fetches the transaction and runs the decoder"
    url: "https://github.com/Kenbak/zecblock/blob/main/lib/wasm-loader.ts"
  - label: "Decoder source (Rust, compiled to WebAssembly)"
    url: "https://github.com/Kenbak/zecblock/blob/main/wasm/src/lib.rs"
  - label: "Vizor release notes: viewing key export"
    url: "https://github.com/chainapsis/vizor-wallet/blob/main/release_notes/v0.0.48.md"
  - label: "ZIP 316: Unified Addresses and Unified Viewing Keys"
    url: "https://zips.z.cash/zip-0316"
tags: ["privacy", "shielded", "developers"]
related: ["what-can-a-zcash-explorer-see", "what-does-a-zcash-unified-address-reveal", "zcash-hidden-amounts-are-not-zero"]
---

Open [zecblock.com/decrypt](https://zecblock.com/decrypt), enter the transaction ID and your unified full viewing key, and press Decrypt Memo. The decryption runs in your browser, so the key isn't sent to ZecBlock. The memo appears with the amount of the note it came with.

Treat that key with care wherever you use it. A full viewing key can't spend, but it opens the account's history, past and future, and you can't revoke it.

The page works for Orchard and for Ironwood, Zcash's newest shielded pool. It doesn't read memos from the older Sapling pool.

## What you need

You need the transaction ID, which is 64 hexadecimal characters and appears in your wallet's transaction details.

You also need a unified full viewing key, or UFVK. On mainnet it starts with `uview`. In Vizor, export it from Settings or from the account menu, after confirming your wallet password. In Zingo CLI the command is `export_ufvk`. The key must include an Orchard part, which also covers Ironwood.

An address won't work: a `u1` address can receive money but can't read anything. A seed phrase is far more than you need. Never paste one into a website, this one included.

## What leaves your browser

The transaction ID does. The page needs the raw transaction, so it makes this request:

```bash
curl 'https://api.zecblock.com/v1/transactions/0b83a0392b8b2ad73464d45989a64d30fa5310440bee99c8c6519e76e6d344bc/raw'
```

```json
{
  "txid": "0b83a0392b8b2ad73464d45989a64d30fa5310440bee99c8c6519e76e6d344bc",
  "hex": "0600008098b684d89230e142…"
}
```

Trimmed; the response wraps this in `data`. That hex is public and the same for everybody. A WebAssembly module on your device then tries your key against each Orchard and Ironwood action in it.

ZecBlock can still see that your network address asked for that transaction. If that link matters to you, use a VPN or Tor, or decrypt with your own wallet and node.

## How to check that the key stays local

Open your browser's developer tools, choose the Network tab and decrypt something. You should see the raw transaction request, with no viewing key in its address or body.

That is a basic inspection. A dishonest page could encode a key before sending it, so searching for `uview` isn't enough on its own. For a stronger check, read the two short files that do the work: the [code that fetches the transaction](https://github.com/Kenbak/zecblock/blob/main/lib/wasm-loader.ts) and the [decoder](https://github.com/Kenbak/zecblock/blob/main/wasm/src/lib.rs).

## Reading several memos at once

The Inbox tab scans a range of recent blocks for anything your key can open. You choose the latest 48, 288, 1,152 or 8,064 blocks, or everything since your wallet's birthday block.

A block arrives about every 25 seconds, so 1,152 blocks is about 8 hours and 8,064 is a little over two days.

The scan downloads the same compact block data for everyone who picks that range and tests it on your device. When it finds a match, it fetches those raw transactions to read the full memos. At that point the server can see which transactions were requested.

## Why no memo appeared

"No text memo in this transaction" covers three situations. The note may be yours with an empty memo, which is normal. The memo may hold data that isn't readable text. Or the key doesn't match any output.

If you were the sender, the page won't show what you wrote. It looks for notes your account received, including change. Your wallet may still show the memo from its own records.

If the transaction is Sapling only, the page says so. Use the wallet that received it.

A transparent transaction has no memo at all.

If only one memo appears and you expected more, use the Inbox tab with a range that includes the block. Single Message returns the first readable memo it finds.

## What to send when someone asks for proof of payment

Don't send your viewing key to settle one payment, because it opens everything else too. If one does leak, move the funds to a new account. The old history stays readable.

A transaction ID alone can't prove who received a shielded payment or how much they received. Ask whether your wallet can export a proof for a single payment, or let the recipient confirm it from their side.

## For developers

ZecBlock's API and MCP server have no endpoint that accepts a viewing key. Fetch raw transactions from `/v1/transactions/:txid/raw` and decrypt them in your own process.

Orchard and Ironwood use the same key material but separate decryption domains. A decoder that only knows Orchard will silently fail on Ironwood notes.

A memo field is 512 bytes. Trailing zeros are padding, and not every memo is UTF-8 text.
