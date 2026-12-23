---
title: "How do I query the Zcash blockchain with SQL?"
summary: "Open Zift, switch to SQL and run a read-only PostgreSQL query over 25 Zcash datasets, free and without a key. AI assistants can run the same SQL through ZecBlock's MCP server."
reviewed: "2026-12-23"
releaseAt: "2026-12-24"
category: "developers"
sources:
  - label: "Zift SQL workspace"
    url: "https://zecblock.com/zift"
  - label: "ZecBlock MCP server"
    url: "https://zecblock.com/docs/mcp"
  - label: "Dataset definitions"
    url: "https://github.com/Kenbak/zecblock/blob/main/lib/ask/research-catalogue.js"
  - label: "Zcash block 3,690,004"
    url: "https://zecblock.com/block/3690004"
tags: ["developers","network","sql"]
related: ["connect-zecblock-mcp","latest-zcash-block","zcash-hidden-amounts-are-not-zero"]
---


Open [Zift](https://zecblock.com/zift), ZecBlock's SQL workspace, press SQL, type a query and choose Run SQL. It's PostgreSQL, it's read-only and you don't need an account.

Here is a first query to try.

```sql
SELECT height, transactions, fees
FROM blocks
WHERE height BETWEEN 3690000 AND 3690005
ORDER BY height
```

| height | transactions | fees |
|---|---|---|
| 3690000 | 3 | 35000 |
| 3690001 | 4 | 20000 |
| 3690002 | 4 | 39200 |
| 3690003 | 1 | 0 |
| 3690004 | 6 | 52044 |
| 3690005 | 2 | 3000 |

Fees are in zatoshis. Divide by 100,000,000 for ZEC. You can check any row on its block page, such as [block 3,690,004](https://zecblock.com/block/3690004).

## Which tables can I query?

There were 25 datasets as of December 23, 2026. These are the ones most questions need.

| Table | One row is |
|---|---|
| `blocks` | A block, with its size, fees and transaction count |
| `transactions` | A confirmed transaction, with its fee and which shielded pools it used |
| `flows` | A public move of ZEC into or out of a shielded pool |
| `addresses` | A transparent address, with its balance and totals |
| `address_activity` | One address in one transaction |
| `value_pools_daily` | A day's closing balance for every pool |
| `mining_daily` | A mining pool's blocks on one day |
| `swap_daily` | A day of cross-chain swaps by venue and token |
| `reorgs`, `orphaned_blocks` | Chain reorganizations and the blocks they replaced |
| `post_quantum_transactions` | A transaction using Bonsai, the post-quantum coins added by the NU8 upgrade |
| `labels` | A known address, such as an exchange wallet |

Zift lists every table and column under the editor in SQL mode.

## Why do two transaction counts disagree?

`blocks.transactions` includes the coinbase, the transaction that pays the miner. The `transactions` table leaves it out. So block 3,690,004 has six transactions in one table and five rows in the other.

This matters most for blocks that contain nothing but a coinbase. They have no rows at all in `transactions`, and a grouped query skips them without warning.

Take the 1,000 blocks from 3,700,000 to 3,700,999 and ask for the average number of transactions per block, coinbase excluded.

```sql
SELECT count(*) AS heights, round(avg(n), 3) AS per_block
FROM (
  SELECT height, count(*) AS n
  FROM transactions
  WHERE height BETWEEN 3700000 AND 3700999
  GROUP BY height
) g
```

This returns 4.184, from only 586 blocks. The other 414 were empty and dropped out. The true average is 2.452.

## How do I keep empty blocks in the result?

Start from `blocks` and left join the grouped transactions.

```sql
WITH tx AS (
  SELECT height, count(*) AS n,
         count(*) FILTER (WHERE shielded) AS shielded
  FROM transactions
  WHERE height BETWEEN 3700000 AND 3700999
  GROUP BY height
)
SELECT count(*) AS blocks,
       sum(coalesce(tx.n, 0)) AS transactions,
       sum(coalesce(tx.shielded, 0)) AS with_shielded_part,
       count(*) FILTER (WHERE tx.n IS NULL) AS empty_blocks,
       round(avg(coalesce(tx.n, 0)), 3) AS per_block
FROM blocks b
LEFT JOIN tx ON tx.height = b.height
WHERE b.height BETWEEN 3700000 AND 3700999
```

| blocks | transactions | with_shielded_part | empty_blocks | per_block |
|---|---|---|---|---|
| 1000 | 2452 | 1149 | 414 | 2.452 |

Group before you join, as above. If you join blocks straight to transactions and then sum `fees` from `blocks`, each block's fees are counted once per transaction.

If all you need is the count, `transactions - 1` from `blocks` gives the same 2,452 without a join.

## Why did my query time out?

It probably read too many rows. Put a height or time range on every large table, including each side of a join. A `LIMIT` at the end doesn't help, because the database still does the work first.

`timestamp` is in Unix seconds, UTC. Results stop at 200 rows, so aggregate in SQL instead of exporting raw rows.

## Can an AI assistant run the SQL for me?

Yes, through [ZecBlock's MCP server](https://zecblock.com/docs/mcp) at `https://api.zecblock.com/v1/mcp`. The assistant reads the table definitions with `sql_catalogue` and runs one `SELECT` at a time with `sql_query`.

Three fields in the reply are worth reading. `truncated` tells you whether rows were cut off, `indexedThrough` is how recent the data is, and `coverage` says how complete the dataset is known to be. Numbers arrive as strings to keep them exact.
