---
title: "What fee does a Zcash transaction need?"
summary: "The standard Zcash fee is 1,000 zatoshis per logical action, with a minimum of two actions. A simple shielded payment costs 2,000 zatoshis, or 0.00002 ZEC."
reviewed: "2026-12-23"
releaseAt: "2026-12-26"
category: "network"
sources:
  - label: "ZIP 317: Proportional Transfer Fee Mechanism"
    url: "https://zips.z.cash/zip-0317"
  - label: "ZIP 2009: Reduce Marginal Fee to 1000 Zatoshis"
    url: "https://zips.z.cash/zip-2009"
  - label: "Block 3,590,000, where the new standard starts"
    url: "https://zecblock.com/block/3590000"
  - label: "ZecBlock API: GET /v1/network/fees"
    url: "https://api.zecblock.com/v1/network/fees"
  - label: "ZecBlock API: node census"
    url: "https://api.zecblock.com/v1/network/nodes/stats"
  - label: "ZecBlock SQL dataset transactions (Zift)"
    url: "https://zecblock.com/zift"
tags: ["developers", "fees", "network"]
related: ["zcash-wallet-fingerprints", "what-can-a-zcash-explorer-see", "zcash-hidden-amounts-are-not-zero"]
---

Pay 1,000 zatoshis per logical action, and count at least two actions. A plain shielded payment is two actions, so its standard fee is 2,000 zatoshis, which is 0.00002 ZEC.

This is the fee wallets agree to pay, set by ZIP 317. It isn't a consensus rule. Each node sets the lowest fee it will accept, and paying the standard keeps you clear of those limits.

Many tutorials and libraries still say 5,000 per action and a 10,000 minimum. That was the standard until block 3,590,000, mined on November 19, 2026. On December 22, 427 of the 505 simplest shielded payments on the chain paid the new 2,000 zatoshis and 71 still paid 10,000.

## How to count logical actions

ZIP 317 charges for the work a transaction creates, not for the amount sent. Sending 1 ZEC and sending 10,000 ZEC cost the same if the transactions have the same shape. Add these up:

- For the transparent part, take the larger of the input side and the output side. For ordinary addresses that is close to the number of inputs or the number of outputs, whichever is higher. The rule works on bytes, 160 per standard input (150 before the NU8 upgrade of December 2026) and 34 per standard output, rounded up.
- For Sapling, take the larger of spends and outputs.
- For Orchard and for Ironwood, Zcash's newest shielded pool, count the actions in each.

Then the fee is `1,000 × max(2, actions)`.

| Transaction | Actions | Standard fee |
|---|---|---|
| Ironwood to Ironwood, two actions | 2 | 2,000 zatoshis |
| One transparent input into Ironwood | 1 + 2 = 3 | 3,000 zatoshis |
| Ironwood to one transparent address | 1 + 2 = 3 | 3,000 zatoshis |
| One transparent input, two transparent outputs | 2 | 2,000 zatoshis |
| 15 transparent inputs into Ironwood | 15 + 2 = 17 | 17,000 zatoshis |

The post-quantum transparent coins that arrived with NU8, called Bonsai, have much larger inputs. An ordinary one counts as ten actions, or 10,000 zatoshis, under the revision of ZIP 317 written for that upgrade.

The API returns the current parameters:

```bash
curl 'https://api.zecblock.com/v1/network/fees'
```

Trimmed; the response wraps this in `data`, as does the one below:

```json
{
  "fees": { "low": 0.00002, "standard": 0.00003, "high": 0.00005 },
  "unit": "ZEC",
  "zip317": { "marginalFee": 1000, "graceActions": 2 }
}
```

`low`, `standard` and `high` are the fees for two, three and five actions. They aren't speed tiers.

## Check the fee on a real transaction

[Transaction 50367688…234d](https://zecblock.com/tx/50367688e29932c4c7785e61187e65001e4adf38686d81f521e58d54cb09234d) is the simplest case, a payment inside Ironwood.

```bash
curl 'https://api.zecblock.com/v1/transactions/50367688e29932c4c7785e61187e65001e4adf38686d81f521e58d54cb09234d'
```

```json
{
  "blockHeight": "3704001",
  "size": 9166,
  "feeZat": "2000",
  "ironwoodActions": 2,
  "inputCount": 0,
  "outputCount": 0
}
```

Two actions, 2,000 zatoshis.

[Transaction b9051eea…3c40](https://zecblock.com/tx/b9051eea1d7884d24d6365a55bb4166e85f5513461ec83edf4e776e72de53c40) has the same two Ironwood actions and also pays one transparent address. Its `feeZat` is `3000`.

Use `feeZat`, an exact string, rather than the `fee` number in ZEC.

## Which fee are wallets really paying?

To compare like with like, take transactions that are 9,166 bytes long with two Ironwood actions and no Orchard or Sapling part. The payment above is one of them, and they all have the same standard fee. This query runs in [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, or through the `sql_query` tool on ZecBlock's MCP server:

```sql
SELECT date_trunc('day', to_timestamp(timestamp))::date AS date,
  count(*) AS txs,
  count(*) FILTER (WHERE fees = 2000) AS fee_2000,
  count(*) FILTER (WHERE fees = 10000) AS fee_10000
FROM transactions
WHERE timestamp >= 1795392000 AND timestamp < 1797984000
  AND bytes = 9166 AND ironwood_actions = 2
  AND orchard_actions = 0 AND NOT sapling
GROUP BY 1 ORDER BY 1
```

A few of the 30 rows, by UTC day:

| Day | Transactions | Paid 2,000 | Paid 10,000 |
|---|---|---|---|
| Nov 23, 2026 | 452 | 146 | 306 |
| Dec 10, 2026 | 915 | 97 | 818 |
| Dec 17, 2026 | 341 | 256 | 85 |
| Dec 21, 2026 | 852 | 339 | 509 |
| Dec 22, 2026 | 505 | 427 | 71 |

The seven left over on December 22 all paid 2,400 zatoshis.

The old fee was the more common one every day until December 16. The new one has led on most days since, though December 21 went the other way. This counts transactions, not wallets, so one busy sender can move a day.

## Can you pay less than the standard?

Sometimes, but don't build on it. Each node decides what it relays and each miner decides what it includes.

Nodes running Zakura accept 400 zatoshis per action, with the same two-action minimum, so 800 is their floor. Not every node runs Zakura. ZecBlock's census at 17:40 UTC on December 23, 2026 counted 184 Zakura nodes and 216 Zebra nodes among 404 active ones. A payment at 800 zatoshis may be refused by the node you send it to, or travel poorly after that.

It can get mined. This query counts transactions below the standard minimum since shortly before the change:

```sql
SELECT date_trunc('day', to_timestamp(timestamp))::date AS date,
  fees, count(*) AS txs
FROM transactions
WHERE height BETWEEN 3575000 AND 3707750 AND fees < 2000
GROUP BY 1, 2 ORDER BY 1, 2
```

24,420 transactions paid exactly 800 zatoshis, and all but four of them were mined from November 18 to 20. Only three others paid less than 2,000. So some miners took the low fee. The chain can't show how many cheaper transactions were never mined.

## Why matching everyone else matters

The fee is public, even on a fully shielded transaction. An unusual one makes a payment easier to pick out and to group with others like it.

So pay exactly the standard. Overpaying at 10,000 has the same drawback as underpaying, and it will stand out more as fewer wallets do it.

## If you maintain a wallet or library

- Replace a hardcoded 5,000 with 1,000 for transactions expected in block 3,590,000 or later.
- Keep the two-action minimum. The smallest standard fee is 2,000.
- Recompute the fee after adding inputs. Collecting twenty small transparent coins makes a twenty-action transaction before the shielded part is counted.
- If broadcast returns `fee-too-low`, recalculate the fee before retrying.
- Don't derive a fee from recent averages. `/v1/network/fee-distribution` shows what was paid, including by old wallets and large sweeps. Its median for December 22 was 10,000 zatoshis across all transactions that paid a fee, five times the minimum.

ZIP 2009, which made the change, was still marked "Proposed" on December 23, 2026, although its activation height has passed and wallets are using it.
