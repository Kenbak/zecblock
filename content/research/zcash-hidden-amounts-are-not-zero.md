---
title: "Why does a shielded Zcash transaction show 0 ZEC?"
summary: "It shows zero because the field counts transparent inputs and outputs, and there are none. The shielded amount is encrypted, so the right value to store is null."
reviewed: "2026-12-23"
releaseAt: "2026-12-24"
category: "privacy"
featured: true
sources:
  - label: "Transaction 01b6e965…b9fc (fully shielded)"
    url: "https://zecblock.com/tx/01b6e96534ebca8a043f1a648695209d7d119d4589b2b2bfccaeb617ab3cb9fc"
  - label: "ZecBlock API: GET /v1/transactions/shielded"
    url: "https://api.zecblock.com/v1/transactions/shielded?limit=3"
  - label: "ZecBlock SQL datasets transactions and flows (Zift)"
    url: "https://zecblock.com/zift"
tags: ["developers", "shielded", "privacy"]
related: ["what-can-a-zcash-explorer-see", "shielded-pool-balances-vs-flows", "zcash-transaction-fee"]
---

The zero is the total of the transaction's transparent inputs or outputs, and a fully shielded transaction has none. The amount that moved is encrypted. It could be 0.01 ZEC or 10,000 ZEC, and nobody without a viewing key can tell.

If you are looking at your own payment, nothing is lost and nothing went wrong. Your wallet shows the real amount, because it has the key.

If you write software, this matters more. Of the 73,882 shielded transactions mined between November 23 and December 22, 2026 UTC, 22,023 had no deposit or withdrawal amount in ZecBlock's records of public flows. That is 29.8%. Treat those as zero and your averages and totals are wrong, with no error to warn you.

## What the API returns

```bash
curl 'https://api.zecblock.com/v1/transactions/shielded?limit=3'
```

Two of the rows returned on December 23, 2026. Trimmed; the response wraps the list in `data`.

```json
[
  {
    "txid": "e92a2e82b276759aca44dba261127c6c8ec848f5e9eee4fb437e78bfd566b020",
    "flowType": "fully_shielded",
    "amountZec": null,
    "pool": "ironwood"
  },
  {
    "txid": "e2829ae50abdd5bd088d175d8bacc5cb1d261235859457962bcfb5804eef613a",
    "flowType": "deshield",
    "amountZec": 5.19003,
    "pool": "ironwood"
  }
]
```

The second has an amount because ZEC left the pool for a transparent address. The first is `null` because nothing crossed to or from a transparent address, so there is no public amount to report.

This list also uses `fully_shielded` for a move between two pools, such as from Orchard to Ironwood, Zcash's newest pool. In that case the amount crossing between the pools is public, and you'll find it in the transaction's value balances. Check those before you label a row as encrypted.

`amountZec` is a number in ZEC. For exact accounting, fetch the transaction and use the fields ending in `Zat`, which are strings of zatoshis (100,000,000 to 1 ZEC).

## The fields that look like an amount

This is what `/v1/transactions/:txid` returns for [a fully shielded transaction](https://zecblock.com/tx/01b6e96534ebca8a043f1a648695209d7d119d4589b2b2bfccaeb617ab3cb9fc):

| Field | Value | What it means |
|---|---|---|
| `totalInputZat` | `"0"` | No transparent inputs |
| `totalOutputZat` | `"0"` | No transparent outputs |
| `valueBalanceIronwoodZat` | `"2000"` | Net value that left the pool |
| `feeZat` | `"2000"` | Fee paid to the network |
| `ironwoodActions` | `2` | Actions, including possible padding |

None of these is the payment. The value balance is the easiest to get wrong, because it isn't zero and it has the right unit. Here it equals the fee, since the fee is all that left Ironwood. Label it "amount" and you will tell a user that somebody sent 0.00002 ZEC.

## Three states, not two

Keep these separate all the way from the database to the screen:

| State | Example | What to store |
|---|---|---|
| Known | A transaction with no transparent outputs has a transparent total of exactly 0 | The number, including a real 0 |
| Encrypted | A payment inside Ironwood | Null, with the reason `encrypted` |
| Unavailable | The indexer hasn't caught up yet | Null, with the reason `unavailable` |

An encrypted amount will still be encrypted tomorrow. An unavailable one is worth retrying. If both are plain null, your retry logic can't tell them apart, so give the reason its own field:

```json
{ "amountZat": null, "amountStatus": "encrypted" }
```

On screen, write "Hidden" or "Encrypted". Avoid "0 ZEC", and avoid "N/A", which reads like a fault.

## How a zero spreads

The usual causes are small. `amount || 0` in JavaScript turns null into zero, and so does `COALESCE(amount, 0)` in SQL. A column declared `NOT NULL DEFAULT 0` does it too, when your insert leaves the amount out.

Averages then drop. SQL's `avg` skips nulls but includes zeros, so replacing nulls changes the answer.

Totals look complete when they aren't. "Total shielded volume" becomes the total of the amounts you could see. Publish it with the count it leaves out, such as "public amounts only, 22,023 transactions have none".

Filters and alerts go wrong as well. A "small payments" filter collects every private transaction whatever its size, and a rule that watches for zero-value transactions flags ordinary private payments.

## Count the unknowns

This query gives the figures at the top. It runs in [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, or through `sql_query` on the MCP server.

```sql
SELECT count(*) AS shielded_txs,
  count(f.txid) AS with_public_flow
FROM (
  SELECT txid FROM transactions
  WHERE timestamp >= 1795392000 AND timestamp < 1797984000
    AND shielded
) t
LEFT JOIN (
  SELECT DISTINCT txid FROM flows
  WHERE timestamp >= 1795392000 AND timestamp < 1797984000
) f ON f.txid = t.txid
```

It returned 73,882 and 51,859. The difference is 22,023.

Of those, 20,810 used a single pool, so their amounts are encrypted. The other 1,213 touched more than one pool, and what crossed between the pools is public in the transaction itself. A row missing from one table doesn't mean zero, and it doesn't always mean hidden either.

## Watch the minimum-amount filter

`/v1/transactions/shielded` accepts `min_zec`. With the default view, a positive minimum removes fully shielded rows, because an unknown amount can't be compared with a threshold. So `min_zec=1` lists transactions with a public amount of at least 1 ZEC. No API can list every shielded transaction over 1 ZEC.

## A test worth adding

Take one fully shielded transaction and run it through your whole pipeline. Then check that the stored amount is null, the screen doesn't say 0, and the fee isn't labeled as the amount. The transaction in the table above works well because it is confirmed and has nothing transparent in it.
