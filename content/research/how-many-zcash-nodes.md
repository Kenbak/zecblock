---
title: "How many Zcash nodes are there, and are they all upgraded?"
summary: "ZecBlock counted 406 active Zcash nodes on December 23, 2026, all advertising NU8. The count had dropped by a fifth around the upgrade and only partly recovered."
reviewed: "2026-12-23"
releaseAt: "2027-01-15"
category: "network"
sources:
  - label: "ZecBlock node census"
    url: "https://zecblock.com/network/nodes"
  - label: "ZecBlock API: GET /v1/network/nodes/stats"
    url: "https://api.zecblock.com/v1/network/nodes/stats"
  - label: "ZecBlock API: GET /v1/network/nodes/upgrade-readiness"
    url: "https://api.zecblock.com/v1/network/nodes/upgrade-readiness"
  - label: "Block 3,685,000 (NU8 activation)"
    url: "https://zecblock.com/block/3685000"
tags: ["network", "nodes", "upgrades"]
related: ["zcash-wallet-server-sync-status", "zcash-reorgs-per-1000-blocks", "zcash-higher-fee-confirm-faster"]
---

ZecBlock counted 406 active Zcash nodes on December 23, 2026 at 17:30 UTC, and every active node advertised the protocol version for NU8, the latest network upgrade. The 100% sounds stronger than it is. The daily node count had fallen by about a fifth in the week around the upgrade, and a node that disappears also disappears from the percentage.

## The count fell while the percentage reached 100%

NU8 activated at [block 3,685,000](https://zecblock.com/block/3685000) on December 17, 2026 at 03:33 UTC. Here is the median number of active nodes in ZecBlock's samples for each day around it. Zebra and Zakura are the two node programs most operators run.

| Day (UTC) | Active nodes | Zebra | Zakura |
|---|---|---|---|
| December 15 | 464 | 280 | 151 |
| December 16 | 397 | 235 | 151 |
| December 17 | 396 | 210 | 178 |
| December 18 | 385 | 208 | 170 |
| December 19 | 372.5 | 201.5 | 165 |
| December 20 | 361 | 193 | 162 |
| December 21 | 364 | 199 | 159 |
| December 22 | 360 | 194 | 161 |

That is 104 fewer nodes on December 22 than on December 15, a 22% drop. The Zebra count fell while Zakura's rose slightly. Each column is its own median, so Zebra and Zakura need not add up to the total.

The count had partly recovered by the afternoon of December 23, when it was 12.8% higher than 24 hours earlier. The median for that day up to 17:35 UTC was still 362.

Some movement is normal. From November 24 to December 15 the daily median ranged from 392 to 497. December 18 to 22 sits below that whole range, so the dip around NU8 was larger than the usual noise. We can't say why each node left. Some may not have upgraded and some may have been restarting, and the largest daily fall in this table came on December 16, before activation.

Upgraded nodes normally stop accepting peers that use a pre-upgrade protocol version, so nodes left behind drop out of view. Soon after an upgrade, a readiness figure near 100% is what you should expect to see, even if operators were lost along the way. Look at the count next to it.

## What does upgrade readiness measure?

It is the share of active nodes that advertise the reference protocol version or a newer one. For NU8 on mainnet that version is 170210.

A node announces its version when it connects. Nothing in that message proves the software knows the right activation height or enforces the new rules.

The figure also counts every node equally. Miners decide which blocks get built, and one large pool's node matters more there than a hundred hobby nodes. One node might serve an exchange or thousands of wallets, while another serves nobody. The census can't tell which is which.

To see whether the chain is actually holding together, watch the [reorgs page](https://zecblock.com/reorgs). For who is finding the blocks, see [mining](https://zecblock.com/mining).

## Get the node count from the API

The [node census page](https://zecblock.com/network/nodes) has the map, countries and versions. The same summary, with no key needed:

```bash
curl -s 'https://api.zecblock.com/v1/network/nodes/stats' \
  | jq -c '.data.stats | {activeNodes, localPeerNodes, chainQualifiedCrawlerNodes,
                          overlapNodes, observationWindowSeconds}'
```

Trimmed; the response wraps this in `data`:

```json
{"activeNodes":406,"localPeerNodes":368,"chainQualifiedCrawlerNodes":69,"overlapNodes":31,"observationWindowSeconds":3600}
```

The numbers show how the count is made. ZecBlock's own nodes were connected to 368 peers. A crawler found 69 nodes that proved they were on Zcash mainnet. 31 were in both groups, which leaves 406.

Readiness has its own endpoint:

```bash
curl -s 'https://api.zecblock.com/v1/network/nodes/upgrade-readiness' \
  | jq -c '.data | {latestProtocol, referenceUpgrade, readinessPct, latestCount, totalActive}'
```

```json
{"latestProtocol":170210,"referenceUpgrade":"NU8","readinessPct":100,"latestCount":404,"totalActive":404}
```

This call came six minutes after the count above, which is why it shows 404. Always read `totalActive` with `readinessPct`.

The daily table came from `/v1/network/nodes/history?period=30d`, which returns every sample. It is a response of about 2.6 MB, so cache it if you chart it.

## Which software do Zcash nodes run?

At the same observation, 218 of the 406 nodes identified as Zebra and 184 as Zakura. Three were seeders, which help new nodes find peers, and one was something else. Each node reports its own name.

## Nodes the census cannot see

The number is a floor for the public network. A node behind a firewall that never connects to one of ours is invisible. Nodes are counted by IP address, so several behind one address can count once, and one that changes address can briefly count twice.

`totalNodes` in the same response was 6,638. That is every candidate address ever recorded, so don't quote it as the size of the network.
