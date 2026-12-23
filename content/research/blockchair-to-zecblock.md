---
title: "How do I move Zcash API calls from Blockchair to ZecBlock?"
summary: "Most Blockchair Zcash dashboards map to one ZecBlock endpoint. Address dashboards split in two, one for history and one for unspent outputs, and amounts become strings in zatoshis."
reviewed: "2026-12-23"
releaseAt: "2026-12-24"
category: "developers"
sources:
  - label: "Zcash APIs compared"
    url: "https://zecblock.com/docs/zcash-apis"
  - label: "ZecBlock REST API"
    url: "https://zecblock.com/docs"
  - label: "Blockchair API documentation (dashboards, limits, stats, broadcast)"
    url: "https://github.com/Blockchair/Blockchair.Support/blob/master/API_DOCUMENTATION_EN.md"
  - label: "Address compared on both services"
    url: "https://zecblock.com/address/t1ewXTvioNXo9fRZfjhnwnayQRYBJ5P4ebX"
tags: ["developers"]
related: ["zcash-address-balance-and-history","zcash-confirmed-utxos","where-is-my-zcash-transaction"]
---


Most Blockchair calls for Zcash map to a single ZecBlock endpoint. The exception is the address dashboard. If you read both its transactions and its unspent outputs, you'll make two requests on ZecBlock.

The main reason to move is shielded detail. Blockchair's transaction dashboard gives one figure for shielded value, `shielded_value_delta`. ZecBlock gives you a balance change and an action count for each pool, including Ironwood, Zcash's newest shielded pool. If your app covers many chains and only needs transparent balances, staying on Blockchair is reasonable. The [API comparison](https://zecblock.com/docs/zcash-apis) covers both.

ZecBlock needs no API key. The default limits are 600 requests a minute per IP, and 120 a minute for address lookups. Blockchair allows up to 1,440 requests a day without a key.

## Which ZecBlock endpoint replaces each Blockchair call?

Blockchair paths start from `https://api.blockchair.com/zcash`. ZecBlock paths start from `https://api.zecblock.com/v1`.

| Blockchair | ZecBlock | What to read |
|---|---|---|
| `/stats` | `/network/stats` | Height, difficulty, hashrate and supply |
| `/dashboards/block/:height` or `:hash` | `/blocks/:heightOrHash` | `hash`, `transaction_count`, `transactions` |
| `/dashboards/transaction/:hash` | `/transactions/:txid` | `status`, `blockHash`, `feeZat` |
| `/raw/transaction/:hash` | `/transactions/:txid/raw` | `hex` |
| `/dashboards/address/:address` | `/addresses/:address` | `balanceZat`, `transactions` |
| The `utxo` array of the same call | `/addresses/:address/utxos` | `utxos`, `totalValueZat` |
| `POST /push/transaction` | `POST /transactions/broadcast` | `txid` |

Responses come wrapped in `data`, without Blockchair's extra level keyed by the hash or address.

`/transactions/:txid` returns 404 until ZecBlock has indexed the transaction in a block. For a pending one, use `/mempool/:txid` and read `inMempool`.

## How do an address balance and its UTXOs map across?

We asked both services about [an address](https://zecblock.com/address/t1ewXTvioNXo9fRZfjhnwnayQRYBJ5P4ebX) that ZecBlock labels Grayscale Zcash Trust. As of December 23, 2026 they agreed on the balance, the amounts received and sent, the 33 transactions and the two unspent outputs.

Here is ZecBlock's side.

```bash
curl 'https://api.zecblock.com/v1/addresses/t1ewXTvioNXo9fRZfjhnwnayQRYBJ5P4ebX'
```

Trimmed; the response wraps this in `data`.

```json
{
  "balanceZat": "2387296686310",
  "totalReceivedZat": "188454745798105",
  "totalSentZat": "186067449111795",
  "txCount": 33
}
```

Blockchair calls these `balance`, `received`, `spent` and `transaction_count`. Its amounts are JSON numbers. ZecBlock's are strings, so parse them as big integers.

Now ask for one unspent output.

```bash
curl 'https://api.zecblock.com/v1/addresses/t1ewXTvioNXo9fRZfjhnwnayQRYBJ5P4ebX/utxos?limit=1'
```

```json
{
  "totalCount": 2,
  "totalValueZat": "2387296686310",
  "utxos": [
    {
      "txid": "2a78a3d0bd97975dd23cf0e2b0d99caa91b4a682c702a853eba53c87a6d17cfd",
      "vout": 1,
      "valueZat": "2387296486310",
      "height": 3484308
    }
  ]
}
```

That single output is 200,000 zatoshis short of the total, a gap small enough to miss in a chart. Read `totalValueZat` for the balance instead of summing the rows on one page.

The fields map like this: `transaction_hash` becomes `txid`, `index` becomes `vout`, `value` becomes `valueZat` and `block_id` becomes `height`.

Blockchair lists the newest output first, while ZecBlock sorts by transaction ID. Compare the two lists as sets of `txid` and `vout`.

Blockchair includes unconfirmed activity unless you add `state=latest`. ZecBlock's UTXO list covers confirmed outputs only, so add that option before comparing.

## What replaces limit and offset?

Blockchair pages both arrays with `limit` and `offset`. ZecBlock gives each list its own cursor.

For history, send `pagination.nextCursor` as `cursor`, with the next `page` number and the same `limit`. The history stays fixed at one block while you page through it. If a cursor expires you get a 409 and start again without one.

For unspent outputs, send that endpoint's own `nextCursor`. No page number is needed.

## Which units change?

Amounts ending in `Zat` are zatoshis, and 100,000,000 zatoshis make one ZEC.

Watch `fee`. On `/transactions/:txid` it is in ZEC, and `feeZat` has the exact integer. Inside the transaction rows of a block it is already in zatoshis.

A `null` amount means ZecBlock doesn't know the value. Don't convert it to zero.
