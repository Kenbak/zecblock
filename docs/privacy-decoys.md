# Decoy padding for inbox scans

## The problem

The inbox scan is careful about the first step: it streams whole ranges of compact blocks and matches them against the viewing key inside the browser, so the server never learns which transactions match.

The second step undid that. To decrypt memos, the scan downloaded the full matching transactions with:

```
POST /api/tx/raw/batch  { txids: [only the matching ids] }
```

Every id in that request belongs to the person scanning. Anyone who can see these requests (the API operator, a hosting provider, or someone who gains access to logs) could link all of a user's shielded transactions together and to their IP address. That is the linkage shielded Zcash is designed to prevent.

## The fix

Each raw-transaction request now mixes the real ids with **decoys**:

1. **Decoy pool.** While streaming compact blocks, the scan keeps a bounded pool (up to 8,192 ids) of every shielded transaction it has seen in the same block range. Decoys therefore look like real candidates: same pools, same heights, same request.
2. **k decoys per real id.** By default each real transaction is joined by 9 decoys, so a server trying to pick the user's transaction from a request has a 1 in 10 chance. Users can choose 19 decoys (1 in 20) or turn padding off in the UI.
3. **Bucketed size.** The number of real ids in a request is rounded up to a power of two (1, 2, 4, 8, 10) before padding, so request size reveals only a coarse bucket, not the exact number of matches.
4. **Shuffled with a CSPRNG.** Real and decoy ids are shuffled with `crypto.getRandomValues` (rejection sampling, no modulo bias), so position gives nothing away.
5. **Never decrypted.** Decoys are dropped as soon as the response arrives. Only real ids reach the decryption workers, and a missing decoy is ignored while a missing real transaction still fails the scan, so no notes are silently skipped.
6. **Own transactions excluded.** Ids already matched by the viewing key are never used as decoys.

The viewing key itself was already kept in the browser; `server/tests/decoy-padding.test.js` now checks that too, by asserting that no 16-character piece of the key appears in any request URL or body.

## Cost

Measured with `node scripts/decoy-cost.js` on synthetic blocks of 40 shielded transactions each:

| Your transactions | Decoys per tx | Requests | Transactions downloaded | Server's chance of picking yours |
|---|---|---|---|---|
| 1 | 0 | 1 | 1 | certain |
| 1 | 9 | 1 | 10 | 1 in 10 |
| 1 | 19 | 1 | 20 | 1 in 20 |
| 10 | 0 | 1 | 10 | certain |
| 10 | 9 | 1 | 100 | 1 in 10 |
| 10 | 19 | 2 | 200 | 1 in 20 |
| 100 | 0 | 1 | 100 | certain |
| 100 | 9 | 10 | 1000 | 1 in 10 |
| 100 | 19 | 20 | 2000 | 1 in 20 |

Padding multiplies the number of full transactions downloaded by about k + 1. The scan already streams every compact block in the range, so for typical inboxes this adds a small amount on top of the existing download.

## What this does not protect against

- **Repeated scans (intersection).** If a user scans the same range twice, their real ids appear in both sets of requests while the random decoys change, so comparing the two can narrow down the real ones. Choosing decoys deterministically per transaction (from a secret stored only in the browser) would close this and is the natural next step.
- **Network metadata.** The server still sees the requester's IP address and when each request is made. Tor or a VPN is still needed to hide who is scanning.
- **Small ranges.** If the scanned range contains fewer transactions than needed, requests carry every available decoy but can fall short of k.
- **Coarse count.** The size bucket reveals roughly how many matches were found in a request (for example, "between 3 and 4").

## Tests

```
npm run test:privacy
```

Runs `server/tests/decoy-padding.test.js`, which records every request a scan makes and checks that:

- no request contains only matching ids, and each real id is hidden among at least k decoys
- request size depends only on the bucket, not the exact match count
- real ids appear at random positions
- the user's own transactions are never reused as decoys
- decoys are never decrypted, a missing decoy is tolerated, and a missing real transaction still fails the scan
- the viewing key never appears in any request
- turning padding off restores the original requests
