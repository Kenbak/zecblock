---
title: "How much ZEC is exposed to quantum computers?"
summary: "On December 23, 2026, 6.72 million ZEC sat in transparent coins whose public key is already on the blockchain, about 39% of all ZEC. Post-quantum Bonsai coins held 5,078.70 ZEC."
reviewed: "2026-12-23"
releaseAt: "2027-01-05"
category: "quantum"
sources:
  - label: "ZecBlock quantum readiness"
    url: "https://zecblock.com/quantum"
  - label: "ZecBlock exposed transparent addresses"
    url: "https://zecblock.com/quantum/exposed"
  - label: "ZIP 2005: Ironwood Quantum Recoverability"
    url: "https://zips.z.cash/zip-2005"
  - label: "ZIP 2009: marginal fee of 1,000 zatoshis"
    url: "https://zips.z.cash/zip-2009"
  - label: "ZecBlock REST API: GET /v1/quantum/exposure, /v1/quantum/stats and /v1/shielded-pools/overview"
    url: "https://zecblock.com/docs"
  - label: "ZecBlock SQL workspace (Zift)"
    url: "https://zecblock.com/zift"
tags: ["quantum", "bonsai", "nu8", "transparent", "shielded", "api"]
related: ["is-zcash-quantum-safe", "move-zec-to-quantum-safe-address", "how-much-zec-is-shielded", "zcash-supply-lockboxes-and-nsm-accounting"]
---


About 6.72 million ZEC, or 39% of all ZEC, sits in transparent coins whose public key is already on the blockchain. A large enough quantum computer could work out the private key from the public one and spend those coins. No such computer is known to exist today.

Coins protected against that attack are still rare. Bonsai, the post-quantum transparent coins added in the NU8 upgrade on December 17, 2026, held 5,078.70 ZEC six days later.

## Where all the ZEC stands

These are figures from December 23, 2026:

| ZEC in | Amount | What a quantum computer would mean |
|---|---:|---|
| Transparent, public key visible | 6,717,207.99 | The key could be worked out from the chain |
| Other transparent, not Bonsai | about 5,397,000 | The key is hidden until the coins are spent |
| Bonsai | 5,078.70 | Needs a hash-based signature to spend |
| Ironwood, the newest shielded pool | 4,414,855.14 | Built to be recoverable, not yet quantum-secure |
| Older shielded pools | 491,751.99 | Not recoverable by design; move them to Ironwood |

An ordinary transparent address (`t1...`) shows only a fingerprint of its public key. The key itself appears the first time you spend from the address. Anything still there afterwards, or sent there later, is exposed.

That is why reusing an address matters. 287,018 reusable addresses make up nearly all of the exposed amount, along with 97 old outputs that had their keys written in from the start.

## Who holds the exposed coins

| Holder | ZEC | Share |
|---|---:|---:|
| Labeled exchanges | 4,214,328.53 | 62.74% |
| No label | 2,420,775.39 | 36.04% |
| Other labeled services | 74,117.53 | 1.10% |
| Labeled mining pools | 7,986.54 | 0.12% |
| Total | 6,717,207.99 | 100% |

Exchanges reuse addresses constantly, so it makes sense that they hold most of it: just 147 addresses. They are also in a position to fix it, by moving coins to new addresses. The exchange share could be higher still, since some of the unlabeled coins may be theirs.

Most exposed coins aren't forgotten, either. 82.60% arrived at their current address within the last year. Only 181,789.42 ZEC (2.71%) has been sitting for five years or more.

## Who has moved to Bonsai?

Few people so far. From NU8 to block 3,707,744, this is everything that went in and out:

| Bonsai coins | ZEC |
|---|---:|
| In from older transparent addresses | 4,592.98 |
| In from shielded pools | 1,385.85 |
| Out to shielded pools | -836.33 |
| Out to older transparent addresses | -63.72 |
| Fees | -0.08 |
| Held | 5,078.70 |

Most of the ZEC that came from older addresses wasn't exposed in the first place. Only 144.73 ZEC, or 3.15%, came from addresses whose key was already visible.

Bonsai transactions are bigger. For a simple payment with one input and two outputs, the median was 8,034 bytes, compared with 240 bytes for an ordinary transparent one. The median fees people paid were 53,000 and 10,000 zatoshis. Those are habits rather than prices: the standard fee is now 1,000 zatoshis per logical action, with a minimum of 2,000.

Bonsai protects the signature, not your privacy. Its addresses and amounts are public, like any transparent coin.

## What about shielded ZEC?

Shielded coins have a different problem. Ironwood was designed so that its coins could be recovered through a future upgrade if quantum computers arrive ([ZIP 2005](https://zips.z.cash/zip-2005)). That recovery step doesn't exist yet.

The next step has a target date. As stated on [our quantum page](https://zecblock.com/quantum), Zcash Labs is aiming for January 2027 for an upgrade that makes Ironwood post-quantum sound, meaning a quantum computer couldn't create fake shielded ZEC. It would happen in place, so holders wouldn't need to move their coins.

Protecting the privacy of shielded payments from quantum computers is a separate piece of work. It is still a draft and has no date.

## Follow the numbers

The [quantum page](https://zecblock.com/quantum) has the live split, and you can browse the [exposed addresses](https://zecblock.com/quantum/exposed). The exposure figures come from an hourly snapshot:

```bash
curl 'https://api.zecblock.com/v1/quantum/exposure'
```

Trimmed; the response wraps this in `data`:

```json
{
  "asOf": "2026-12-23T17:17:37.969Z",
  "height": 3707702,
  "totalZat": "671720798661269",
  "byEntity": [
    { "key": "exchange", "zat": "421432852878158", "addresses": 147, "outputs": 0 },
    { "key": "mining", "zat": "798653922537", "addresses": 23, "outputs": 0 },
    { "key": "other", "zat": "7411753031501", "addresses": 3, "outputs": 0 },
    { "key": "unlabelled", "zat": "242077538829073", "addresses": 286845, "outputs": 97 }
  ]
}
```

The other numbers come from different endpoints and were read at block 3,707,750, a few minutes later:

- `/v1/shielded-pools/overview` has the pool balances and the Bonsai total.
- `/v1/quantum/stats` has the Bonsai flows under `flows.totals`, and the size and fee comparison under `network.cost.spendCohorts`. That sample had 56 Bonsai and 12,246 ordinary payments, all since NU8.

For history, use SQL in [Zift](https://zecblock.com/zift), ZecBlock's query workspace:

```sql
SELECT date, height, exposed, exchange, unlabelled
FROM quantum_exposure_daily
ORDER BY date DESC
LIMIT 7
```

Each row is a balance in zatoshis (100,000,000 per ZEC), so compare days but don't add them up. Finished days keep their last hourly reading, and today's row keeps changing. The history starts on December 16, 2026.
