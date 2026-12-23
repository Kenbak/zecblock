---
title: "How much ZEC do exchanges hold?"
summary: "Ten labeled exchanges and custodians held 4,278,380.81 ZEC on December 23, 2026, about a quarter of all ZEC. The real total could be quite different, and Grayscale's own filing shows why."
reviewed: "2026-12-23"
releaseAt: "2026-12-24"
category: "exchanges-and-swaps"
featured: true
sources:
  - label: "ZecBlock exchanges"
    url: "https://zecblock.com/exchanges"
  - label: "Grayscale Zcash Trust Form 10-Q, period ended September 30, 2026"
    url: "https://www.sec.gov/Archives/edgar/data/1720265/000172026526000013/zcsh-20260930.htm"
  - label: "ZecBlock REST API: GET /v1/exchange-flows/balances"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock MCP server"
    url: "https://zecblock.com/docs/mcp"
tags: ["exchanges", "balances", "reserves", "api"]
related: ["how-to-read-zcash-exchange-netflows", "how-much-withdrawn-zcash-gets-shielded", "zcash-rich-list-what-it-hides"]
---


The exchange and custodian wallets we can identify held 4,278,380.81 ZEC on December 23, 2026. That is about a quarter of all ZEC. It is the balance of the addresses we have labels for, which is not the same as everything those companies hold.

## How far off can it be?

Grayscale gives us a rare chance to check. Its Zcash trust reports its holdings to the US Securities and Exchange Commission, and [its filing](https://www.sec.gov/Archives/edgar/data/1720265/000172026526000013/zcsh-20260930.htm) says it held 617,643.15 ZEC on September 30, 2026.

At the end of that same day, the addresses we label as Grayscale held 195,920.30 ZEC. We could see less than a third of it.

The filing doesn't list any addresses, so we can't say where the rest was. It could have been at addresses nobody has linked to Grayscale, at addresses we label as something else, or in a shielded pool. The trust's coins are kept by Coinbase Custody, so some of them may even be counted under another name in the table below.

Most exchanges don't publish a figure to compare against, so for them we can't tell how much is missing.

## Labeled balances by exchange

Balances at block 3,707,747 on December 23, 2026:

| Name | Type | ZEC |
|---|---|---:|
| Binance | Exchange | 1,133,817.12 |
| Coinbase | Exchange | 1,014,464.62 |
| Gemini | Exchange | 794,557.76 |
| Kraken | Exchange | 493,301.74 |
| Coinbase Prime | Custodian | 436,913.00 |
| Grayscale | Custodian | 176,643.60 |
| OKX | Exchange | 108,932.16 |
| KuCoin | Exchange | 55,072.51 |
| Gate | Exchange | 32,676.18 |
| Bitget | Exchange | 32,002.13 |
| Total | | 4,278,380.81 |

We leave out Hyperunit, a bridge that holds ZEC for people trading on Hyperliquid. Its labeled wallets held another 155,925.50 ZEC.

## Why the real number is different

Exchanges open new wallets all the time and rarely announce them. Until someone links a new wallet to the exchange, its coins are missing from the total. When an exchange moves its savings to a fresh address, its balance here can drop sharply even though nothing left the company.

Coins in a shielded pool are missing too. The chain shows how much ZEC each pool holds, but not whose it is.

Labels can also be wrong in the other direction. If we credit an address to the wrong company, that company's balance looks too high.

## Is this proof of reserves?

No. Proof of reserves asks whether a company can pay everyone back. You need two numbers for that: what it holds and what it owes its customers. These addresses can tell you something about the first and nothing about the second.

A rising balance isn't a warning sign or a good sign by itself, either. It may be customers depositing, or us finding another wallet.

## Look up a balance

The [exchanges page](https://zecblock.com/exchanges) charts these balances, and you can pick a single exchange, such as [Kraken](https://zecblock.com/exchanges?exchange=kraken).

The API gives you the same daily history:

```bash
curl 'https://api.zecblock.com/v1/exchange-flows/balances?entity=grayscale&from=2026-09-30&to=2026-09-30'
```

Trimmed; the response wraps this in `data`:

```json
{
  "entity": "grayscale",
  "labelVersion": "c1:fdccc59970d874cc",
  "days": [
    { "date": "2026-09-30", "coverage": "complete", "balanceZat": "19592030134971" }
  ]
}
```

`balanceZat` is in zatoshis, so divide by 100,000,000 to get ZEC. Use `entity=exchanges` for the ten in the table.

When we add or fix a label, we recalculate the past as well. If you save these numbers, save `labelVersion` with them, so you can tell a real change from a new label.
