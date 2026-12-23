---
title: "How do you verify a Zero Indexer attestation for Zcash?"
summary: "Check four things separately: the signed evidence, the TLS certificate, the software measurements and the time. ZecBlock checks every endpoint it lists every five minutes."
reviewed: "2026-12-23"
releaseAt: "2027-01-21"
category: "privacy"
sources:
  - label: "ZecBlock Zero Indexer attestation monitor"
    url: "https://zecblock.com/network/attestations"
  - label: "ZecBlock API: GET /v1/network/attestations"
    url: "https://api.zecblock.com/v1/network/attestations"
  - label: "Zero Indexer announcement, Zcash Community Forum"
    url: "https://forum.zcashcommunity.com/t/zero-indexer-protecting-network-privacy-for-zcash-users/57113"
  - label: "Zec.rocks shim deployment source"
    url: "https://github.com/zecrocks/zero-shim-deploy"
  - label: "Caution platform and CLI source"
    url: "https://codeberg.org/caution/platform"
tags: ["privacy", "network", "wallets"]
related: ["zcash-wallet-server-sync-status", "how-many-zcash-nodes"]
---

Check four things, and keep the answers separate: the enclave's signed evidence is genuine, the certificate inside it matches your connection, the software measurements match a build someone reproduced, and the check is recent. A pass on the first says nothing about the third.

As of December 23, 2026 at 20:32 UTC, three of the four mainnet endpoints ZecBlock monitors passed all four. The other, Noir Wallet's shim, passed the evidence, certificate and time checks, and its software matched the measurements Noir published. ZecBlock has not reproduced that build.

## What Zero Indexer is for

Shielded transactions hide amounts and addresses on the chain. They do not hide your IP address from the server your wallet talks to. That server can link the address to the transaction you submit.

Zero Indexer is a privacy layer for wallet servers that tries to break the link. A small program called a shim sits in front of a wallet server. According to its [announcement](https://forum.zcashcommunity.com/t/zero-indexer-protecting-network-privacy-for-zcash-users/57113), the shim passes ordinary requests through and sends transactions leaving the Orchard shielded pool to a second program, the hub. The hub mixes transactions from several shims and broadcasts them in a batch every 20 blocks, without learning the users' IP addresses. A transaction can therefore wait for up to 20 blocks before it reaches the network, a little over eight minutes at Zcash's 25-second target.

Both run in AWS Nitro enclaves, isolated environments that can sign a statement about the code they started with. That statement is the attestation. It exists so you don't have to take the operator's word for which program is running.

## See the current status

The [attestation monitor](https://zecblock.com/network/attestations) shows each endpoint with its checks. From the API:

```bash
curl -s 'https://api.zecblock.com/v1/network/attestations' \
  | jq -c '.data.endpoints[] | {id, role, evidence: .latest.evidence,
           tls: .latest.tlsBinding, release: .latest.release, checked: .latest.checkedAt}'
```

Trimmed; the response wraps this in `data`:

```json
{"id":"zecrocks-mainnet","role":"shim","evidence":"verified","tls":"matched","release":"reproduced_match","checked":"2026-12-23T20:32:03.631Z"}
{"id":"fastz-mainnet","role":"shim","evidence":"verified","tls":"matched","release":"reproduced_match","checked":"2026-12-23T20:32:03.640Z"}
{"id":"noir-mainnet","role":"shim","evidence":"verified","tls":"matched","release":"published_match","checked":"2026-12-23T20:32:04.135Z"}
{"id":"caution-hub","role":"hub","evidence":"verified","tls":"matched","release":"reproduced_match","checked":"2026-12-23T20:32:04.136Z"}
```

## What each field proves

`evidence: verified` means the enclave answered a fresh random challenge with a statement whose signature chains to the AWS Nitro root certificate, and whose timestamp was recent. A recorded old answer would fail. This proves that a real enclave answered, and nothing yet about what it runs.

`tlsBinding: matched` means the domain and certificate fingerprint inside the signed statement are the ones our connection used. Without this, someone could sit in the middle, forward a genuine attestation and still read the traffic.

`release: reproduced_match` means the measurements in the statement (`PCR0`, `PCR1` and `PCR2`, fingerprints of the enclave image) equal those from an independent rebuild of a reviewed source commit. The other values are `published_match`, which relies on measurements the developer published, `mismatch`, and `unconfirmed`, which means there was nothing to compare with.

`checkedAt` is the time. Checks run every five minutes, and `freshForMs` in the response is 900,000, so treat anything older than 15 minutes as unknown.

## Why does the pinned hub say "unconfirmed"?

The shim's build contains the address of the hub it should use, and ZecBlock also connects to that exact address. The result is in `pinnedHub`, and its `release` is always `unconfirmed`, because that check only asks whether a genuine enclave answers there. It has no reference build to compare with.

The hub's own entry, `caution-hub`, does have one. Compare the two:

```bash
curl -s 'https://api.zecblock.com/v1/network/attestations' \
  | jq -c '.data.endpoints
      | (.[] | select(.id == "zecrocks-mainnet") | .pinnedHub.latest),
        (.[] | select(.id == "caution-hub") | .latest)
      | {release, pcr0: .pcrs.PCR0[0:16], cert: .certificateFingerprint[0:16]}'
```

```json
{"release":"unconfirmed","pcr0":"217c9abe6ed3961f","cert":"0b8c096fb8f4d6d0"}
{"release":"reproduced_match","pcr0":"217c9abe6ed3961f","cert":"0b8c096fb8f4d6d0"}
```

The measurements and the certificate are the same (shortened here; compare the full values, and `PCR1` and `PCR2` too). ZecBlock makes the same comparison in `pinnedHub.listedHub`, which reads `same` here. So the hub at the address built into the shim runs the software that was reproduced.

## Can you verify it without trusting ZecBlock?

Yes. Start by asking the enclave for its own statement. The endpoint takes a POST with a random challenge, and opening it in a browser returns an error:

```bash
curl -s -X POST https://zero.zec.rocks/attestation \
  -H 'Content-Type: application/json' \
  -d "{\"nonce\":\"$(openssl rand -base64 32)\"}" | jq -c 'keys'
```

```json
["document","manifest"]
```

`document` is the signed statement in base64. Checking its signature takes a tool that understands AWS Nitro attestations. Caution, the company behind the hub, publishes an [open-source command-line tool](https://codeberg.org/caution/platform) that does it. According to its documentation, this command fetches the statement, rebuilds the enclave from source and compares the measurements:

```bash
caution verify --attestation-url https://zero.zec.rocks/attestation
```

Run it from a checkout of the [shim's source](https://github.com/zecrocks/zero-shim-deploy), at the commit given in `baseline.commit` for that endpoint in ZecBlock's response. The rebuild is the slow step. It is also the one that ties the running program to code you can read.

To check the certificate yourself, print the fingerprint your own connection sees and compare it with `certificateFingerprint`:

```bash
openssl s_client -connect zero.zec.rocks:443 -servername zero.zec.rocks </dev/null 2>/dev/null \
  | openssl x509 -outform der | openssl dgst -sha256
```

## What an attestation does not tell you

These checks use ZecBlock's connections. They don't verify the session your wallet opens, so the best place for the check is inside the wallet itself.

A matching build shows that the running code is the code that was reviewed. That code can still have bugs.

Batch size matters as well, and the monitor doesn't measure it. A batch with one transaction hides very little.
