---
title: "Why are my ZEC amounts off by one zatoshi?"
summary: "Because a ZEC amount passed through a floating-point number. 0.29 ZEC becomes 28,999,999 zatoshis when multiplied and rounded down. Parse the decimal string, or use zatoshi fields."
reviewed: "2026-12-23"
releaseAt: "2027-01-15"
category: "developers"
sources:
  - label: "ZecBlock API documentation"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock API: GET /v1/addresses/rich-list"
    url: "https://api.zecblock.com/v1/addresses/rich-list?limit=100"
  - label: "MDN: BigInt"
    url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/BigInt"
  - label: "ZecBlock unit converter"
    url: "https://zecblock.com/tools/unit-converter"
tags: ["developers", "api"]
related: ["zcash-rich-list-what-it-hides", "zcash-cross-chain-swap-volume", "zcash-higher-fee-confirm-faster"]
---

A ZEC amount went through a floating-point number somewhere. In JavaScript, `Math.floor(0.29 * 1e8)` is 28,999,999 when it should be 29,000,000, because 0.29 has no exact binary form. Work in whole zatoshis (100,000,000 to 1 ZEC) and parse decimal text directly, and the error goes away.

## How often does it happen on real data?

We took the 100 largest transparent addresses from ZecBlock's API as of December 23, 2026. Each has a balance, a total received and a total sent, given both as a ZEC number and as an exact zatoshi string. That is 300 pairs.

Converting the ZEC number with `Math.floor(zec * 1e8)` gave the wrong answer for 8 of the 300. `Math.round` got those eight right and a different one wrong.

The first case is the total sent by the largest address on the list:

```js
8747843.406425 * 1e8              // 874784340642499.9
Math.floor(8747843.406425 * 1e8)  // 874784340642499
// exact value: 874784340642500
```

The one that `Math.round` got wrong is the total received by a Binance hot wallet:

```js
40900551.2295818 * 1e8              // 4090055122958180.5
Math.round(40900551.2295818 * 1e8)  // 4090055122958181
// exact value: 4090055122958180
```

An error of one zatoshi is worth nothing, but it breaks any code that checks for equality. A payment looks underpaid, a ledger refuses to balance, or a transaction is rejected because its inputs and outputs don't add up.

## Are zatoshis safe as JavaScript numbers?

For a single amount, yes. JavaScript represents every whole number exactly up to 9,007,199,254,740,991. In zatoshis that is about 90 million ZEC, and the maximum supply is 21 million. Any balance or payment fits.

Running totals are different. They can count the same coins many times, so they can pass 21 million. The Binance hot wallet above had received 40.9 million ZEC in total. A sum over many addresses or years can go past the safe limit, and then whole numbers lose precision as well. `BigInt` has no such limit.

## Three bugs to look for

The first is rounding down after multiplying. `Math.floor`, `parseInt`, `Math.trunc` and Python's `int()` all drop the fraction, so 28,999,999.999999996 loses a whole zatoshi.

The second is adding up ZEC decimals. Adding `0.1` ten times gives 0.9999999999999999, and comparing that with 1 fails. Add zatoshis, then format once at the end.

The third is printing tiny amounts. One zatoshi as a JavaScript number prints as `1e-8`. A form field, a CSV file or an API that expects a plain decimal can misread or reject it.

## Parse and format ZEC in JavaScript

These two functions never create a fractional number:

```js
const ZAT = 100_000_000n;
const MAX_ZAT = 21_000_000n * ZAT;

function formatZec(zat) {
  const n = BigInt(zat);
  const sign = n < 0n ? '-' : '';
  const abs = n < 0n ? -n : n;
  return `${sign}${abs / ZAT}.${String(abs % ZAT).padStart(8, '0')}`;
}

function parseZec(text) {
  const m = /^(\d+)(?:\.(\d{1,8}))?$/.exec(text);
  if (!m) throw new Error(`not a ZEC amount: ${text}`);
  const zat = BigInt(m[1]) * ZAT + BigInt((m[2] ?? '').padEnd(8, '0'));
  if (zat > MAX_ZAT) throw new Error(`more than 21 million ZEC: ${text}`);
  return zat;
}

formatZec('4090055122958180')  // '40900551.22958180'
parseZec('0.29')               // 29000000n
formatZec(1)                   // '0.00000001'
parseZec('1e-8')               // Error: not a ZEC amount: 1e-8
```

`parseZec` rejects more than eight decimals on purpose. Zcash has no unit smaller than a zatoshi, so extra digits mean that something went wrong earlier. Pass it text from the user or the API, not a number you converted to a string.

It also rejects anything above the 21 million supply cap, which is right for a payment or a balance. Remove that check if you parse running totals.

`BigInt` values can't go through `JSON.stringify`. Convert them to strings first.

## The same thing in Python

```python
from decimal import Decimal

int(0.29 * 100_000_000)             # 28999999
int(Decimal("0.29") * 100_000_000)  # 29000000
```

The quotes matter. `Decimal(0.29)` without them copies the inexact number and starts from 0.28999999999999998.

## Which fields to use in the ZecBlock API

Prefer fields ending in `Zat`. They are whole zatoshis as strings, so no JSON parser can round them:

```bash
curl -s 'https://api.zecblock.com/v1/addresses/rich-list?limit=1' \
  | jq '.data.addresses[0] | {totalSent, totalSentZat}'
```

Trimmed; the response wraps this in `data`:

```json
{
  "totalSent": 8747843.406425,
  "totalSentZat": "874784340642500"
}
```

Not every field follows that pattern, so check the unit in the [API documentation](https://zecblock.com/docs) for each endpoint:

- On `/v1/blocks`, `total_fees` is in zatoshis even though the name doesn't say so.
- On `/v1/transactions/shielded`, `amountZec` is a ZEC number. For fully shielded transactions it is `null`.
- On `/v1/crosschain/analytics`, volumes are decimal strings in ZEC.

That `null` deserves its own test. It means the amount is hidden, and `Number(null)` is 0 in JavaScript. Check for `null` before converting, or your totals will quietly treat private payments as empty ones.

For a quick manual check, use the [unit converter](https://zecblock.com/tools/unit-converter).
