---
title: "Is my Zcash wallet server synced? How to check it"
summary: "Compare the server's block height and hash with an independent copy of the chain. If both match, the server is synced and a stuck wallet has another problem."
reviewed: "2026-12-23"
releaseAt: "2027-01-23"
category: "developers"
sources:
  - label: "ZecBlock wallet server checks"
    url: "https://zecblock.com/network/wallet-servers"
  - label: "ZecBlock API: GET /v1/network/wallet-servers"
    url: "https://api.zecblock.com/v1/network/wallet-servers"
  - label: "lightwalletd source"
    url: "https://github.com/zcash/lightwalletd"
  - label: "grpcurl"
    url: "https://github.com/fullstorydev/grpcurl"
tags: ["network", "wallets", "developers"]
related: ["zero-indexer-attestations", "zcash-anchor-root-debugging", "how-many-zcash-nodes"]
---

Compare the server's block height and block hash with a second source that follows the chain independently. If the height is within a block or two and the hash matches, the server is synced and a stuck wallet has some other problem.

ZecBlock does this comparison for 32 public endpoints run by two operators, fastz.cash and zec.rocks. As of December 23, 2026 at 17:36 UTC, all 32 answered, and all reported the same block and hash as our index.

## Check a public server on ZecBlock

Open [zecblock.com/network/wallet-servers](https://zecblock.com/network/wallet-servers) and find the host your wallet uses. Most wallets show it in their settings under a name like "server" or "endpoint". If it is marked as behind or on a different chain, switch to another server in the wallet's settings.

The API has the same checks, with no key:

```bash
curl -s 'https://api.zecblock.com/v1/network/wallet-servers' \
  | jq '.data.operators[].endpoints[] | select(.host == "zec.rocks") | .latest'
```

Trimmed; the response wraps this in `data`:

```json
{
  "checkedAt": "2026-12-23T17:36:53.757Z",
  "reachable": true,
  "height": 3707750,
  "hash": "00000000011e91c54175369a1d5a7a9bf7923d601c462e214fe282fc5fcaa413",
  "responseMs": 31,
  "chainName": "main",
  "vendor": "ECC LightWalletD",
  "version": "v0.7.0",
  "nodeSubversion": "/Zebra:8.0.0/",
  "chain": "canonical",
  "tipDelta": 0
}
```

`vendor` is the server software. The zec.rocks servers run lightwalletd, and the 27 fastz.cash ones report `Ztreamer`.

## How to read the result

Read the fields in this order:

1. `checkedAt`. If it is more than 300 seconds old (`staleAfterSeconds` in the response), the rest describes the past.
2. `reachable`. A server that does not answer within 5 seconds is recorded as not answering. That can be a network problem between us and it.
3. `tipDelta`. The difference in blocks from our index. Zero is level, negative is behind. ZecBlock calls a server behind at 3 blocks or more, about 75 seconds at Zcash's 25-second target. It is `null` when there was nothing to compare against.
4. `chain`. `canonical` means the server's tip hash matches the block we have at that height. `different` means it doesn't, and `unknown` means we could not compare.

Height alone is not enough. A server can report the right height while sitting on a competing block, and only the hash shows it. A single `different` result is often a short-lived fork that clears within a block or two. One that persists deserves attention.

## Check a server that is not listed

For your own server, or any other, ask it for its newest block. This works with [grpcurl](https://github.com/fullstorydev/grpcurl) on servers that have gRPC reflection turned on. Replace `zec.rocks:443` with your server:

```bash
grpcurl -d '{}' zec.rocks:443 cash.z.wallet.sdk.rpc.CompactTxStreamer/GetLatestBlock
```

```json
{
  "height": "3707760",
  "hash": "Tj4p1NegBhP3nrXdKZUNfVY/VrprkdelDySjAAAAAAA="
}
```

If grpcurl complains about the reflection API, the server is not necessarily broken. You need to pass it the lightwalletd `.proto` files with `-proto`.

The hash is base64 with its bytes in reverse order. This turns it into the form explorers use (on Linux, write `tac` in place of `tail -r`):

```bash
echo 'Tj4p1NegBhP3nrXdKZUNfVY/VrprkdelDySjAAAAAAA=' \
  | base64 -d | xxd -p -c 1 | tail -r | tr -d '\n'
```

```text
0000000000a3240fa5d7916bba563f567d0d9529ddb59ef71306a0d7d4293e4e
```

Now ask ZecBlock for the block at that height:

```bash
curl -s 'https://api.zecblock.com/v1/blocks/3707760' | jq -r '.data.hash'
```

```text
0000000000a3240fa5d7916bba563f567d0d9529ddb59ef71306a0d7d4293e4e
```

The two match, so the server is on the same chain. To see whether it is also up to date, compare its height with ZecBlock's newest block:

```bash
curl -s 'https://api.zecblock.com/v1/blocks?limit=1' | jq -r '.data[0].height'
```

At 25 seconds per block, a gap of one or two can appear just because a block arrived between the two commands.

## Check that the server was upgraded

A server can be level and still have a problem after a network upgrade. `GetLightdInfo` shows which rules it follows:

```bash
grpcurl zec.rocks:443 cash.z.wallet.sdk.rpc.CompactTxStreamer/GetLightdInfo \
  | jq '{chainName, consensusBranchId, blockHeight}'
```

```json
{
  "chainName": "main",
  "consensusBranchId": "42e13092",
  "blockHeight": "3707750"
}
```

`chainName` should be `main`. If `consensusBranchId` differs from what an up-to-date server reports, the node behind it was not upgraded, and the transactions your wallet builds from its answers can be rejected.

## The server is synced but the wallet is stuck

If the checks above pass, look at the wallet:

- It may still be scanning. A shielded wallet tests each block for notes that belong to it. After a long break or a restore, that takes time however healthy the server is.
- Its birthday height may be wrong. A restored wallet that starts scanning after your first payment never sees that payment. One that starts far too early takes much longer.
- It may have followed a fork. If the wallet stored blocks that were later replaced, it has to rewind and scan them again.
- It may be using another machine. Names such as `zec.rocks` can route by location, so you may reach a different server from the one we checked.

Switching to another server and letting the wallet continue is a quick test. If the second one behaves the same way, the first was not the cause.

## What the ZecBlock list covers

The list is a registry of known public servers, and a missing server may be perfectly healthy. ZecBlock's own server, `rpc.zecblock.com:443`, is left out because the checks run from the same machine.

`responseMs` is one request from that machine. It says nothing about how fast the server will be for you. The response holds only the latest check, with no uptime history.
