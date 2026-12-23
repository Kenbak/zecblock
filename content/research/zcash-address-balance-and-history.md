---
title: "How do I check a Zcash address balance and transaction history?"
summary: "Paste a transparent Zcash address (t1 or t3) into ZecBlock to see its balance and every transaction. Shielded balances are private and can't be looked up by anyone."
reviewed: "2026-12-23"
releaseAt: "2026-12-24"
category: "developers"
sources:
  - label: "Example address on ZecBlock"
    url: "https://zecblock.com/address/t3aPMe94jMKyrgkbH5SSukimvdMFJ59EFhP"
  - label: "ZecBlock REST API"
    url: "https://zecblock.com/docs"
tags: ["developers","privacy","wallets"]
related: ["zcash-confirmed-utxos","what-does-a-zcash-unified-address-reveal","zatoshi-float-parsing-bugs"]
---


Paste a transparent Zcash address into [ZecBlock](https://zecblock.com/). You'll see its balance and its full transaction history, both of which are public. Transparent addresses start with `t1` or `t3`.

## Can I see the rest of the wallet?

No. The page covers one address, and most wallets hold more than that. A wallet can have several transparent addresses, and its shielded ZEC doesn't appear on any public page.

A Unified Address, which starts with `u1`, can include a transparent address. Looking that part up shows only its transparent activity. To see your own shielded balance, use your wallet.

## How do I get an address balance from the API?

This example uses [an address](https://zecblock.com/address/t3aPMe94jMKyrgkbH5SSukimvdMFJ59EFhP) that ZecBlock labels Gemini Cold Wallet.

```bash
curl 'https://api.zecblock.com/v1/addresses/t3aPMe94jMKyrgkbH5SSukimvdMFJ59EFhP'
```

As of December 23, 2026 it returned the following. Trimmed; the response wraps this in `data`.

```json
{
  "balanceZat": "20892090013445",
  "totalReceivedZat": "134766024576890",
  "totalSentZat": "113873934563445",
  "txCount": 106,
  "pagination": {"page": 1, "limit": 25, "total": 106, "totalPages": 5, "hasNext": true}
}
```

Amounts are in zatoshis, and 100,000,000 make one ZEC. This address held 208,920.90013445 ZEC. Received minus sent gives the balance exactly.

The amounts are strings because large values lose digits when a program reads them as ordinary decimals. Parse them as whole numbers. If one is `null`, ZecBlock doesn't have it, so don't work out a balance from the others.

Addresses starting with `tu1` work here too. These hold Bonsai coins, the post-quantum transparent coins added by the NU8 upgrade.

## Why are the received and sent totals so large?

They count change. A transparent transaction spends whole coins and sends the leftover back, often to the same address.

The newest transaction in this history shows how it works.

```json
{
  "txid": "0fc9f363201531869fc5127e1482ffbad7f84b262e79908f036210d3f1d56e1b",
  "blockHeight": 3587635,
  "inputValue": 5391790013445,
  "outputValue": 1391790013445,
  "netChange": -4000000000000
}
```

The address put in about 53,918 ZEC and got about 13,918 back as change. It really sent 40,000 ZEC. The totals still go up by the full amounts on both sides.

Use `netChange` for what a transaction did to the balance. In these rows the amounts are plain numbers in zatoshis, not strings.

## How do I download the full history?

The first response holds the newest 25 transactions. You can ask for up to 100 with `limit=100`.

For the next page, take `pagination.nextCursor` and send it with the page number and the same limit.

```bash
curl -G 'https://api.zecblock.com/v1/addresses/t3aPMe94jMKyrgkbH5SSukimvdMFJ59EFhP' \
  --data-urlencode 'page=2' \
  --data-urlencode 'limit=25' \
  --data-urlencode 'cursor=PASTE_NEXT_CURSOR'
```

Repeat until `hasNext` is false. All three values have to match. A cursor sent without its page number returns a 400 error.

The history is frozen at the block where you started, given as `snapshotHeight`, so new transactions can't shift the pages. The balance keeps updating, so save the one from your first page if you plan to compare.

A cursor lasts an hour. If you get a 409, start again without one.

## Does an address tell me who owns it?

Not by itself. ZecBlock names some well-known addresses, such as exchange wallets. Without a label, the page shows what an address did, not whose it is.
