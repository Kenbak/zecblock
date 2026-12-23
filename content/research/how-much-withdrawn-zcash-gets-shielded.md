---
title: "How much ZEC withdrawn from exchanges gets shielded?"
summary: "About 1.5% of the ZEC withdrawn from ten labeled exchanges and custodians between November 23 and December 22, 2026 went into a shielded pool in its next transaction within seven days."
reviewed: "2026-12-23"
releaseAt: "2027-01-20"
category: "exchanges-and-swaps"
sources:
  - label: "ZecBlock exchanges: what happened next"
    url: "https://zecblock.com/exchanges"
  - label: "ZecBlock REST API: GET /v1/exchange-flows/traces and /counterparties"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock MCP server"
    url: "https://zecblock.com/docs/mcp"
tags: ["exchanges", "shielded", "privacy", "api"]
related: ["how-to-read-zcash-exchange-netflows", "why-exchange-balances-are-not-reserves", "where-deshielded-zec-goes", "how-much-zec-is-shielded"]
---


Not much of it, at least not right away. We followed the ZEC withdrawn from ten labeled exchanges and custodians between November 23 and December 22, 2026 (UTC). Of the withdrawals old enough to judge, 1.48% by value went into a shielded pool in the next transaction, within seven days. That is 20,781.56 ZEC.

Most of the rest, 90.92%, moved on to other transparent addresses. The remaining 7.60% was still sitting where it landed a week later.

## What happened after the withdrawal?

All 8,322 withdrawals we recorded in the period, worth 1,586,059.33 ZEC, went to transparent addresses. So shielding that money takes a second transaction, and that second transaction is what we look for.

ZecBlock follows each withdrawal one step forward and gives up after seven days. The money ends up in one of these groups:

- Shielded: the next transaction put it into a shielded pool.
- Moved: the next transaction sent it to transparent addresses.
- Held: it hadn't moved after seven days.
- Post-quantum: it was withdrawn straight to a Bonsai address, the post-quantum transparent coins added in the NU8 upgrade. None was in this period.
- Pending: we haven't traced it yet, usually because its seven days aren't up.

When one transaction does several things at once, we split the value in proportion. If 100 ZEC is spent and 40 of it goes into a shielded pool, 40 counts as shielded and 60 as moved.

## The split by exchange

All the shielded withdrawals came from Binance and Kraken.

| Exchange | Traced (ZEC) | Shielded (ZEC) | Shielded share | Moved (ZEC) | Held (ZEC) |
|---|---:|---:|---:|---:|---:|
| Binance | 337,880.73 | 17,892.97 | 5.30% | 284,248.40 | 35,739.35 |
| Kraken | 116,115.27 | 2,888.59 | 2.49% | 101,847.96 | 11,378.72 |
| The other eight | 949,694.97 | 0 | 0% | 890,120.32 | 59,574.65 |
| All ten | 1,403,690.97 | 20,781.56 | 1.48% | 1,276,216.68 | 106,692.73 |

These percentages are by value, so a few very large withdrawals weigh heavily. OKX and Coinbase Prime alone account for 885,271.38 ZEC of the traced total, and none of that was shielded in the next step.

Another 182,368.36 ZEC, or 11.50% of everything withdrawn in the period, was still pending when we checked on December 23, 2026 at block 3,707,747.

## Does this mean 98.5% stays public?

No. Someone who moves coins to a second address and shields them from there counts as "moved", and someone who shields on day eight counts as "held". We also don't know who owns the receiving address, so "moved" can mean a person tidying up their wallet or a custodian paying a client.

The reverse gap exists too. If an exchange paid a withdrawal out of its own shielded wallet, there would be no labeled address to spot, and it wouldn't be in this data at all.

Read the 1.48% as how much was shielded immediately.

## Get the numbers yourself

The [exchanges page](https://zecblock.com/exchanges) shows this under "What happened next". The API has the same data:

```bash
curl 'https://api.zecblock.com/v1/exchange-flows/traces?entity=exchanges&from=2026-11-23&to=2026-12-22'
```

Trimmed; the response wraps this in `data`. Amounts are in zatoshis, and 100,000,000 zatoshis make 1 ZEC:

```json
{
  "windowDays": 7,
  "totals": {
    "withdrawals": {
      "shielded": { "zat": "2078156146360", "count": 1018 },
      "post_quantum": { "zat": "0", "count": 0 },
      "moved": { "zat": "127621668084030", "count": 5275 },
      "held": { "zat": "10669272720836", "count": 1863 },
      "pending": { "zat": "18236835881397", "count": 1554 }
    }
  }
}
```

Leave `pending` out when you work out a percentage. Those withdrawals still have time to be shielded, so counting them as unshielded makes the share look too low. For the same reason, running this request again later gives slightly different numbers for the same dates.

Don't add up the counts either. A withdrawal that was split between groups is counted in each of them.

The claim that every withdrawal went to a transparent address comes from a sister request:

```bash
curl 'https://api.zecblock.com/v1/exchange-flows/counterparties?entity=exchanges&from=2026-11-23&to=2026-12-22'
```

Through ZecBlock's [MCP server](https://zecblock.com/docs/mcp), the tools are `exchange_flow_traces` and `exchange_flow_counterparties`.
