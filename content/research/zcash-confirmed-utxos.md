---
title: "How do I list confirmed UTXOs for a Zcash address?"
summary: "Call /v1/addresses/:address/utxos for every confirmed unspent output of a transparent Zcash address. Outputs being spent in the mempool stay listed until a block confirms it."
reviewed: "2026-12-23"
releaseAt: "2026-12-28"
category: "developers"
sources:
  - label: "Example address on ZecBlock"
    url: "https://zecblock.com/address/t3Zzv9DB7vHkpTUBHAf3KewPCqH8cqaaAui"
  - label: "ZecBlock REST API"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock OpenAPI schema"
    url: "https://zecblock.com/openapi-v1.json"
  - label: "Zcash protocol specification (coinbase spending rules)"
    url: "https://zips.z.cash/protocol/protocol.pdf"
tags: ["developers","wallets"]
related: ["zcash-address-balance-and-history","zcash-broadcast-timeout","zatoshi-float-parsing-bugs"]
---


Call `/v1/addresses/:address/utxos` on ZecBlock's API. It returns every confirmed, unspent output at a transparent Zcash address, with no key needed.

A UTXO, or unspent transaction output, is a coin that an address has received and not yet spent. The balance is the sum of its UTXOs. Each one is identified by the transaction that created it (`txid`) and its position in that transaction (`vout`).

## How do I get the UTXOs with curl?

This example uses [an address](https://zecblock.com/address/t3Zzv9DB7vHkpTUBHAf3KewPCqH8cqaaAui) that ZecBlock labels as belonging to Luxor, a mining pool.

```bash
curl 'https://api.zecblock.com/v1/addresses/t3Zzv9DB7vHkpTUBHAf3KewPCqH8cqaaAui/utxos?limit=2'
```

As of December 23, 2026 it returned the following. Trimmed; the response wraps this in `data`.

```json
{
  "snapshotHeight": 3707750,
  "snapshotHash": "00000000011e91c54175369a1d5a7a9bf7923d601c462e214fe282fc5fcaa413",
  "totalCount": 102,
  "totalValueZat": "6259278483",
  "utxos": [
    {
      "txid": "01f0aceef7a32f81b48d000a0bc4c4a4a5499642100aa096883072d8d96190b8",
      "vout": 0,
      "valueZat": "41666668",
      "height": 3549739,
      "confirmations": 158012,
      "coinbase": true
    },
    {
      "txid": "0521ee7a4c792e2989838c55f67eacf2c41fbb4861799a7ba023153a84a33ac8",
      "vout": 0,
      "valueZat": "41733770",
      "height": 3559222,
      "confirmations": 148529,
      "coinbase": true
    }
  ],
  "pagination": {"limit": 2, "hasNext": true}
}
```

`totalCount` and `totalValueZat` cover the whole address, not this page. Here that's 102 outputs worth 62.59278483 ZEC. Use them for the balance, and add up rows only as a check.

Each row also has the `scriptPubKey` you need to sign a spend. If it's `null`, ZecBlock doesn't have the script.

## How do I page through all of them?

A page holds 100 outputs unless you set `limit`, which goes up to 1,000. Send `pagination.nextCursor` back as `cursor` to get the next page.

```bash
curl -G 'https://api.zecblock.com/v1/addresses/t3Zzv9DB7vHkpTUBHAf3KewPCqH8cqaaAui/utxos' \
  --data-urlencode 'cursor=PASTE_NEXT_CURSOR'
```

For this address the first page held 100 outputs worth 6,175,819,454 zatoshis. The second held the last two, worth 83,459,029. Together they match `totalValueZat` exactly.

Compare `snapshotHeight` and `snapshotHash` on every page. If either changes, a new block arrived while you were paging, and an output may have been added or spent. Start again for a consistent set. With a block about every 25 seconds, a larger `limit` makes this less likely.

## Can I spend everything on the list?

Not always. There are two things to check.

The first is `coinbase: true`, which marks a block reward. Zcash has two rules for spending one. It needs to be 100 blocks deep, and the transaction that spends it can't have any transparent outputs, so the ZEC has to go into a shielded pool first.

The second is pending spends. The list covers confirmed outputs only. If your wallet has just spent one, it stays on the list until a block includes that transaction, and your change isn't there yet. Keep your own record of outputs you've used, or your next transaction may try to spend one twice.

## Which addresses work?

You can use `t1` and `t3` addresses, and TEX addresses, which start with `tex1`. For a TEX address the response adds the matching `transparentAddress`.

Unified and shielded addresses return an error, because their coins aren't public. Addresses starting with `tu1`, which hold the post-quantum Bonsai coins added by the NU8 upgrade, aren't supported here yet. Their balance is on the regular address endpoint. An error doesn't mean the address is empty.

## What does a 503 mean?

Check `code`. `UTXO_INCONSISTENT` means the outputs are being updated, so try again shortly. `UTXO_SET_TOO_LARGE` means the address has too many outputs to list in time, which can happen with very busy addresses.
