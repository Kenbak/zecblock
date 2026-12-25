---
title: "Paying in USDC with ZEC: what the swap data shows"
summary: "ZEC holders can pay people who want dollars. In the 30 days to December 23, 2026, 9,284 swaps through NEAR Intents turned ZEC into USDC or USDT, with a median of $216.83. About one in ten delivered an exact whole-dollar amount."
reviewed: "2026-12-25"
releaseAt: "2026-12-31"
category: "exchanges-and-swaps"
sources:
  - label: "ZecBlock cross-chain swaps"
    url: "https://zecblock.com/crosschain"
  - label: "ZecBlock API: GET /v1/crosschain/swaps (individual NEAR Intents swaps)"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock API: GET /v1/crosschain/analytics (NEAR Intents)"
    url: "https://api.zecblock.com/v1/crosschain/analytics?period=1y"
  - label: "ZecBlock API: GET /v1/crosschain/venues/analytics (THORChain)"
    url: "https://api.zecblock.com/v1/crosschain/venues/analytics?venue=thorchain&period=30d"
  - label: "ZecBlock API: GET /v1/crosschain/venues/analytics (Maya)"
    url: "https://api.zecblock.com/v1/crosschain/venues/analytics?venue=maya&period=30d"
  - label: "Zashi CrossPay announcement, Zcash Community Forum"
    url: "https://forum.zcashcommunity.com/t/private-cross-chain-payments-with-zashi-crosspay/52189"
tags: ["swaps", "stablecoins", "USDC", "USDT", "payments"]
related: ["zcash-cross-chain-swap-volume", "are-zec-swaps-shielded-on-arrival", "where-deshielded-zec-goes"]
---

You can hold ZEC and still pay someone who wants dollars. Between November 24 and December 23, 2026, 9,284 swaps through NEAR Intents took ZEC on one side and delivered USDC or USDT on the other. They were worth $61.30 million, or 75.2% of the value of all swaps out of ZEC on that venue.

That makes ZEC useful well beyond the places that accept it directly. A swap record doesn't say whether it was a payment or a sale. It does show the exact amount delivered, and that gives a clue.

## The clue is in the round numbers

If you sell 2.45 ZEC, you receive whatever the market gives you, something like 1,870.368834 USDT. If you owe someone 100 USDC, you want exactly 100 to arrive.

Of the 9,284 swaps into USDC or USDT, 968 delivered a whole number of dollars. That is 10.4%. The most common amounts were 10, 100, 5, 1,000 and 2,000.

Another 861 landed on an exact cent, such as 10.76 or 540.60, though 612 of those went to a single address described below. USDC and USDT amounts here usually run to at least six decimals, so chance would put about one swap in 10,000 on an exact cent. In total, 1,829 did, or 19.7%. Without that one address it is 15.1%.

That is far too many for chance. Somebody chose most of those amounts. Wallets now offer this directly: Zodl, then called Zashi, [announced CrossPay](https://forum.zcashcommunity.com/t/private-cross-chain-payments-with-zashi-crosspay/52189) as a way to enter the amount the recipient should get and have shielded ZEC cover it. The pattern shows up in wallets built for Zcash users. Leaving the same address out, 25.2% of the swaps the provider labels as coming from Zodl delivered an exact cent. For Vizor it was 32.2%, or 253 of 786. Among those labelled SwapKit, none of 2,349 did.

An exact amount is not proof of a purchase. Someone can cash out exactly 5,000 USDC to their own account. A real payment can also have an uneven amount if the price was set in another currency. So these shares measure how often the delivered amount was a round one. They don't measure how much commerce there is.

## One address, 1,219 small swaps

The clearest payment-like pattern is on Base. One address there received 1,219 swaps from ZEC in the 30 days, with at least one arriving every day. Together they came to 2,099.97 USDC. Exactly 608 of them were for 1.85 USDC.

That looks like many small charges, though the data doesn't say what for or how many people were paying. At this size, a swap has to be cheap and easy to be worth doing at all.

The address also pulls down the averages. Base has the third-highest number of stablecoin swaps and a median of $1.87. Without that one address, the Base median is $147.94.

## Where the dollars land

| Destination | Swaps | Value (USD) | Share of value | Median swap |
|---|---:|---:|---:|---:|
| Ethereum | 1,965 | $23,910,137 | 39.0% | $884.26 |
| TRON | 2,294 | $15,973,781 | 26.1% | $459.94 |
| Solana | 1,407 | $13,198,414 | 21.5% | $412.74 |
| Arbitrum | 460 | $4,087,009 | 6.7% | $250.84 |
| BNB Smart Chain | 923 | $1,931,590 | 3.2% | $81.23 |
| Base | 1,869 | $1,740,879 | 2.8% | $1.87 |

The remaining 366 swaps went to other chains and add up to 0.7% of the value. USDT and USDC are close overall: $32.45 million against $28.85 million. All of the TRON swaps were USDT, and all of the Base ones were USDC.

## Most swaps are small, most of the money is not

The median ZEC-to-stablecoin swap was worth $216.83. A quarter were under $17.56, and one in ten was above $12,475.80.

Swaps under $100 made up 40.7% of the count and 0.14% of the value. The 1,032 swaps of $10,000 or more were 11.1% of the count and 87.9% of the value. The same route handles a $5 swap and a $100,000 one, so the dollar total mostly describes the large ones. To see everyday use, look at the count.

## More swaps, and more small ones

Here is every month of 2026 for swaps out of ZEC through NEAR Intents:

| Month | Swaps to USDC/USDT | Value (USD) | Share of ZEC outflow value | Median swap |
|---|---:|---:|---:|---:|
| January | 4,239 | $69,898,241 | 70.6% | $1,103.60 |
| February | 3,131 | $41,885,509 | 47.7% | $1,048.01 |
| March | 3,455 | $24,400,343 | 70.3% | $422.83 |
| April | 3,785 | $30,763,471 | 78.5% | $927.00 |
| May | 5,026 | $43,626,552 | 43.8% | $634.09 |
| June | 4,445 | $51,516,958 | 66.9% | $731.28 |
| July | 4,179 | $39,629,299 | 57.4% | $461.47 |
| August | 5,956 | $36,185,006 | 57.8% | $369.66 |
| September | 11,596 | $87,001,865 | 62.2% | $483.62 |
| October | 8,004 | $68,536,047 | 44.0% | $462.37 |
| November | 8,043 | $48,487,500 | 71.6% | $269.54 |
| December 1–23 | 7,378 | $50,703,121 | 76.2% | $232.94 |

The number of swaps nearly doubled, from 4,239 in January to 8,043 in November. Those under $100 more than tripled, from 893 to 2,962. December was close to that in 23 days, with 2,935, helped by the Base address above.

The median fell as smaller swaps joined in, from about $1,100 in January to $233 in December. The Base address explains part of the recent drop. Without it, the median for the latest 30 days is $376.91.

Stablecoins took 59.3% of the value over the whole period. The monthly share moves between 43.8% and 78.5%, and a few large trades can shift it a lot.

## The route works both ways

Stablecoins are also a way in. In the same 30 days, 5,239 swaps turned USDC or USDT into ZEC, worth $37.41 million. That is 58.8% of the value entering ZEC through NEAR Intents, and USDT on TRON alone supplied $15.75 million.

Other assets brought more in than they took out: $26.20 million came into ZEC from everything else, such as BTC, ETH and SOL, and $20.23 million left for it.

## The smaller venues

THORChain sent $1.94 million out of ZEC in the 30 days to December 24, 15:45 UTC, and 77.6% of it went to USDC or USDT. On Maya, the figure was 33.5% of $277,625. Don't add these totals to the NEAR ones, because some swaps can appear in more than one venue's records.

## Method and coverage

- **NEAR Intents, 30 days:** every successful swap from `/v1/crosschain/swaps` created from November 24 to December 23, 2026 (UTC, both days included). That is 16,455 swaps out of ZEC and 9,833 into it.
- **NEAR Intents, 2026:** 69,237 successful swaps from ZEC to USDC or USDT, created January 1 to December 23. Monthly totals for all assets come from the daily series in `/v1/crosschain/analytics`. For the 30-day window, that series and the individual records give the same total.
- **THORChain and Maya:** `/v1/crosschain/venues/analytics`, 30 days ending December 24, 15:45 UTC.
- **History:** NEAR records start on March 30, 2025, Maya on May 21, 2025 and THORChain on October 2, 2026.
- **Dollar values:** reported by the providers, for the asset being swapped from. They are not settlement prices. No NEAR swap in the 30 days or in the 2026 stablecoin set lacked a value. Across both directions, 14 THORChain swaps did, and they are missing from its dollar totals.
- **Stablecoins:** USDC and USDT only. DAI, USDT0, USDCx and other dollar tokens took another $0.91 million in the 30 days and are counted here as other assets.
- **Exact amounts:** based on the delivered amount in the provider's record, not its dollar value.
- **Not covered:** centralized exchanges, other swap services, and refunded or unfinished swaps. The records time the ZEC deposit, not the arrival of the stablecoin, so there are no delivery times here.
