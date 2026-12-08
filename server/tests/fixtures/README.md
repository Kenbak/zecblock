# Public API contract fixtures

Captured 2026-09-14 from:
- https://api.mainnet.cipherscan.app/api/transactions/list?limit=5
- https://api.mainnet.cipherscan.app/api/blocks?limit=5

Preserve field types, especially BIGINT strings and zatoshi amounts. Browser tests may move the timestamp while retaining its string representation so relative-clock assertions remain deterministic.

## NU7 staging transactions

`nu7-staging-transactions.json` contains real Nu7StagingV2 pre/activation/post
coinbases (heights 4,398,755–4,398,757), plus both transactions in fee-bearing
block 4,400,478. Captured 2026-09-28 JST using an isolated validating Zakura
node at revision 738d175061e23d1ad65ec99b2d2a6b5d004bb10f.
Manifest: https://api.nu7.valargroup.dev/v1/network (dashboard https://zakura.com/nu7/).
Activation is 4,398,756 / branch 77190ad9 on this staging fork only.
Expected versions, lock/expiry heights, sizes, action counts and transparent
output zatoshis come from node RPC. This is not official testnet/mainnet activation
certification. Historical v4 fixtures remain in the original corpus.

## Official testnet NU7 accounting

`nu7-accounting.v1.json` is the public `/v1/network/accounting` envelope
captured from `https://api.testnet.zecblock.com` on 2026-10-05 JST
(2026-10-04 21:18:29 UTC), after official activation at 4,465,026.
It retains the real v1 shape: no legacy `success` property inside `data`,
and exact zatoshi amounts encoded as decimal strings. The visibility test
passes it through the shared envelope parser before rendering accounting.

## ZIP 248 v7 (NU8) vectors

`zip248-v7-vectors.json` holds the five typed v7 known-answer vectors from
zakura-core/zakura `9dc9578`, `crates/zakura-chain/src/transaction/v7/tests/vectors.rs`,
which copies them unchanged from the `zcash_primitives` v7 tests. Their encodings,
bundle maps and value pool deltas are real; their signatures and proofs do not
verify. They use the draft version group ID `0xFFFFFFF7` and branch `0x42E13092`
(NU8). The final group ID is proposed as `0x8787A320` (zcash/zips#1519); when it
is fixed, replace these vectors with regenerated ones.

## pqnet NU8 transactions

`pqnet-nu8-transactions.json` holds two real v7 transactions from block 2,276 of
Valar's pqnet, a private NU8 Regtest (Zakura `v1.9.0+81.g9dc9578e0`, testnet
address prefixes): the coinbase, and a Bonsai spend with one post-quantum input
(7,859-byte spend script) and one post-quantum output. Raw hex and expected values
come from the node's `getrawtransaction` (verbosity 0 and 1), captured 2026-12-07
UTC. pqnet resets; these are not public-network transactions.
