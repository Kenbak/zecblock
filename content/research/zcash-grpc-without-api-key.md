---
title: "Is there a free Zcash gRPC server with no API key?"
summary: "Yes. Connect to rpc.zecblock.com:443 over TLS. It speaks the lightwalletd protocol that Zcash light wallets use to sync, and needs no account or key."
reviewed: "2026-12-23"
releaseAt: "2027-01-02"
category: "developers"
sources:
  - label: "ZecBlock light client server"
    url: "https://zecblock.com/docs#light-client-server"
  - label: "Public Zcash wallet servers"
    url: "https://zecblock.com/network/wallet-servers"
  - label: "CompactTxStreamer service definition"
    url: "https://github.com/Kenbak/zecblock/blob/main/server/api/proto/service.proto"
  - label: "Zcash block 3,543,405"
    url: "https://zecblock.com/block/3543405"
tags: ["developers","wallets","network"]
related: ["zcash-wallet-server-sync-status","zcash-websocket-stream","latest-zcash-block"]
---


Yes. ZecBlock runs one at `rpc.zecblock.com:443`. It uses TLS, it's free and there is no account or API key.

It speaks the lightwalletd protocol, whose service is called `CompactTxStreamer`. That's what Zcash light wallets use to download the chain and find your payments on your own device. For testnet, use `testnet.rpc.zecblock.com:443`.

## How do I use it in my wallet?

Look for a server or endpoint option in the wallet's settings. If it wants a URL, enter `https://rpc.zecblock.com:443`. If it asks for a host and a port, enter `rpc.zecblock.com` and `443` and turn TLS on.

Switching servers doesn't move your ZEC or change your keys. Your wallet carries on syncing from the new server.

If you'd like to compare options, the [wallet servers page](https://zecblock.com/network/wallet-servers) tracks other public servers.

## How do I test the connection?

Use [grpcurl](https://github.com/fullstorydev/grpcurl). The server doesn't offer gRPC reflection, so grpcurl needs the protocol files. Download both.

```bash
curl -O https://raw.githubusercontent.com/Kenbak/zecblock/main/server/api/proto/service.proto
curl -O https://raw.githubusercontent.com/Kenbak/zecblock/main/server/api/proto/compact_formats.proto
```

Then ask the server about itself.

```bash
grpcurl -proto service.proto rpc.zecblock.com:443 \
  cash.z.wallet.sdk.rpc.CompactTxStreamer/GetLightdInfo
```

A trimmed response looks like this.

```json
{
  "vendor": "Ztreamer",
  "chainName": "main",
  "consensusBranchId": "42e13092",
  "blockHeight": "3707768"
}
```

`chainName` should be `main` for mainnet. Compare `blockHeight` with the top of the [blocks list](https://zecblock.com/blocks). A difference of a block is normal.

If grpcurl says the server does not support the reflection API, the `-proto` option is missing.

## Why doesn't the block hash match the explorer?

It's the same hash with the bytes in reverse order. Ask for a block to see it.

```bash
grpcurl -proto service.proto -d '{"height": 3543405}' rpc.zecblock.com:443 \
  cash.z.wallet.sdk.rpc.CompactTxStreamer/GetBlock
```

The `hash` field comes back as `Ss1MfuVl+z+xRk4Et/ZG0ZQId2X0s+wfK2okAAAAAAA=`. grpcurl prints raw bytes as base64. Decode it, reverse the bytes and print them as hex.

```bash
python3 -c 'import base64,sys; print(base64.b64decode(sys.argv[1])[::-1].hex())' \
  'Ss1MfuVl+z+xRk4Et/ZG0ZQId2X0s+wfK2okAAAAAAA='
```

```text
0000000000246a2b1fecb3f465770894d146f6b7044e46b13ffb65e57e4ccd4a
```

That matches [block 3,543,405](https://zecblock.com/block/3543405) on ZecBlock. Reverse whole bytes, not single characters. Some libraries do this for you, so check before you reverse it again.

## Why does the block have fewer transactions here?

These are compact blocks, made for finding shielded payments. Block 3,543,405 has seven transactions on the explorer and four in the gRPC response. The missing three are the coinbase, which pays the miner, and two transactions with no shielded part.

If you need fees, full transaction lists or address history, use the REST API at `https://api.zecblock.com/v1`. The REST address won't work in a wallet's server field.

## Why is my wallet still behind?

A server can be at the latest block while your wallet is still scanning. The wallet has to download each compact block and test it against your keys, which takes time after a long break.

Compare the height your wallet has scanned with the server's height. If the server is current, the wait is on your device, and switching servers won't help much.
