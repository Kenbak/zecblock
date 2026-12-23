---
title: "Is ZEC flowing into or out of exchanges?"
summary: "Between November 23 and December 22, 2026, ten labeled exchanges and custodians took in 12,796 ZEC more than they paid out. Add one bridge and the sign flips. How to read and calculate Zcash netflows."
reviewed: "2026-12-23"
releaseAt: "2027-01-04"
category: "exchanges-and-swaps"
sources:
  - label: "ZecBlock exchanges"
    url: "https://zecblock.com/exchanges"
  - label: "ZecBlock REST API: GET /v1/exchange-flows/daily and /events"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock MCP server"
    url: "https://zecblock.com/docs/mcp"
tags: ["exchanges", "netflows", "api", "developers"]
related: ["why-exchange-balances-are-not-reserves", "how-much-withdrawn-zcash-gets-shielded", "zcash-hidden-amounts-are-not-zero"]
---


It depends on what you count as an exchange. Between November 23 and December 22, 2026 (UTC), the ten exchanges and custodians ZecBlock tracks took in 12,796.01 ZEC more than they paid out. Add Hyperunit, the bridge that carries ZEC to Hyperliquid, and the result becomes 6,586.94 ZEC flowing out.

| Group | Deposits (ZEC) | Withdrawals (ZEC) | Net (ZEC) |
|---|---:|---:|---:|
| Ten exchanges and custodians | 1,598,855.34 | 1,586,059.33 | +12,796.01 |
| Hyperunit bridge | 78,281.88 | 97,664.83 | -19,382.95 |
| All eleven | 1,677,137.22 | 1,683,724.16 | -6,586.94 |

Both answers are small next to the 1.6 million ZEC that moved each way. When someone quotes a netflow, ask which exchanges are in it before asking what it means.

## What the number means

Netflow is deposits minus withdrawals. A positive number means more ZEC arrived than left. A negative number means more left.

ZecBlock counts only transfers between a labeled exchange and an outside address. It skips transfers an exchange makes between its own wallets, transfers from one labeled exchange to another, and transactions that mix exchange and outside coins on the sending side. Without those rules, an exchange tidying its wallets would look like a rush of deposits.

Because of the skipped transfers, adding up netflows won't give you the change in an exchange's balance.

A deposit isn't a sale. It can be a market maker moving stock, or a custodian using an address we haven't labeled. The flow tells you where coins went, and the reason is a guess.

## One transfer can make the day

The largest withdrawal in the period was [62,394.08 ZEC](https://zecblock.com/tx/023ee7009a4f17f37f9d2730e418e5b30f9430198f21fda05c0a46d5f1780edb) from Coinbase Prime on December 14, 2026. That is almost five times the ten exchanges' net for the whole month. Look at the individual transfers before reading a mood into a spike.

The [exchanges page](https://zecblock.com/exchanges) lists the largest movements. The API can sort them too:

```bash
curl 'https://api.zecblock.com/v1/exchange-flows/events?entity=exchanges&direction=withdrawal&sort=amount&from=2026-11-23&to=2026-12-22&limit=2'
```

## Get daily netflows from the API

This returns one row per UTC day for all eleven, Hyperunit included:

```bash
curl 'https://api.zecblock.com/v1/exchange-flows/daily?from=2026-11-23&to=2026-12-22'
```

Trimmed; the response wraps this in `data`. Amounts are in zatoshis (100,000,000 per ZEC), sent as text so nothing gets rounded:

```json
{
  "totals": {
    "depositsZat": "167713722176793",
    "withdrawalsZat": "168372415968019",
    "netZat": "-658693791226"
  },
  "days": [
    { "date": "2026-11-23", "coverage": "complete", "netZat": "52563432179" }
  ]
}
```

`/daily` takes one exchange at a time or `all`. It doesn't accept `entity=exchanges`, although `/events`, `/balances` and `/traces` do. To get the ten-exchange total shown on the website, ask for each one and add them up with `BigInt`:

```js
const base = 'https://api.zecblock.com/v1/exchange-flows/daily'
const range = 'from=2026-11-23&to=2026-12-22'
const entities = ['binance', 'kraken', 'coinbase', 'coinbase_prime', 'gemini',
  'grayscale', 'kucoin', 'okx', 'bitget', 'gate']

let net = 0n
for (const entity of entities) {
  const res = await fetch(`${base}?entity=${entity}&${range}`)
  if (!res.ok) throw new Error(`${entity}: HTTP ${res.status}`)
  const { data } = await res.json()
  if (!data.totals) throw new Error(`${entity}: some days are not covered`)
  net += BigInt(data.totals.depositsZat) - BigInt(data.totals.withdrawalsZat)
}
console.log(net) // 1279600980282n
```

## Don't turn missing days into zero

Every day has a `coverage` value, and it decides whether you can use the row.

- `complete`: the whole UTC day is in.
- `partial`: the data stops partway through this day. That is normally today, but it can be an earlier day if our data is running behind.
- `none`: we have nothing for this day, and its amounts are `null`.

If any day you ask for is `none`, `totals` is `null` as well. A quiet day is different: it returns `"0"`.

To see a missing day, ask for a range that ends tomorrow:

```bash
curl "https://api.zecblock.com/v1/exchange-flows/daily?from=$(date -u +%F)&to=$(node -p 'new Date(Date.now()+864e5).toISOString().slice(0,10)')"
```

If the data isn't available at all, you get HTTP 503 with a `Retry-After` header in seconds. Wait that long and try again. If the response says `"status": "stale"`, the numbers are real but something is out of date, and `staleReason` says what.

Past days can change. When we label a new exchange wallet, its old transfers are sorted again, so save `labelVersion` next to any numbers you keep.

Through ZecBlock's [MCP server](https://zecblock.com/docs/mcp), the tools are `exchange_flows_daily` and `exchange_flow_events`.
