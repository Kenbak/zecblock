# Fresh chain-qualified address advertisements

Prepared 2026-10-23. This document defines the release contract and gates; it
is not a record that production has been updated.

The October 19 census repair correctly quarantined legacy undirected adjacency.
Restoring the graph requires new directed receipts, not re-enabling that table.
Migration 039 and `node-topology*` keep this path separate from census v3 and
from the legacy cruncher graph. Active counts and their comparable-history
baseline remain unchanged. Connectivity, overall health and centrality remain
unavailable: address advertisements do not measure remote peer connections.

## Collector contract

Apply `crawler-qualified-gossip.patch` on the deployed chain-proof source tree
`39c9fcd67fb0741f62c2e43e486119d18cbf98ab` (deployed commit
`d3f5c14cd54d1e83d1308af20ec452062c86d97c`). The resulting producer is commit
`cbab96b8edf1baa8298be4dcdfde84f384f44761`, tree
`a919348640c49ba1221ab14dc4d799993382b30a`. Patch SHA-256:
`27ffa589d19bbf46086c060b3eda763da4149863c4fb4b182ee7c6ff6e73b082` (2026-11-24: only the `From:` author email changed; the diff, and so the tree, is identical; the earlier file hashed `d74fd47a…4bba098`. `git am` now records a different commit id for the same tree).

`getmetrics` adds:

- `gossip_provenance: "zcash-mainnet-qualified-addr-v1"`.
- `gossip_truncated`: boolean, including false for an initial/empty snapshot.
- `gossip_edges`: objects with exact `source`, `target` endpoints and actual
  `observed_at_ms` receipt time. Proof stays in the same snapshot's `node_info`.

A source must have a fresh version/verack handshake and pinned checkpoint proof
in the same connection session before its address messages qualify. Reconnect
and invalidated proof clear receipts. Each source retains at most 1,000 targets;
repeated advertisements update their actual receipt time. Receipts expire after
ten minutes. Export includes at most 40,000 edges, newest first with stable
endpoint ties; dropping eligible output sets `gossip_truncated=true`.
Neither this checkpoint proof nor an advertisement proves the target's chain,
current liveness, honest operation, or a remote peer connection.

## Admission, storage and public output

The ingester validates direct, Tor and (since migration 043) regional
`direct-<region>` collector snapshots independently before
merging or collapsing endpoints by IP. It requires a snapshot no older than
three minutes, exact source endpoint membership with fresh same-snapshot proof,
and `handshake <= proof <= receipt <= generation <= ingestion`. Handshake and
proof must each be within one hour and receipt within ten minutes. Public
literal global-unicast IP endpoints with explicit valid ports are admitted;
private, documentation, multicast, DNS, onion and malformed endpoints are not.
Nondefault ports and public IPv6 are allowed. Missing/malformed/oversized
contracts fail closed. Collection via SOCKS does not classify an address as Tor.

Migration **039** creates private `topology_gossip_snapshots` and
`topology_gossip_edges`, owned by `zcash_user` with no PUBLIC privileges. The
identical SQL mirror belongs in the Rust schema repository; this additive
migration does not require an indexer restart. Ingestion replaces each
source's metadata and receipts atomically inside the existing advisory-locked
census transaction. Since the multi-vantage change, a source absent from a run
keeps its last snapshot until its own ten-minute database-clock expiry, an older
generation never replaces a newer one, and unconfigured sources are pruned; see
`REGIONAL-CENSUS-VANTAGES.md`.
Every timestamp is the original evidence time, never database insertion time.

Migration **068** keeps each source's receipts in one private `receipts` JSON
value on its snapshot row, so replacing a snapshot writes one compressed row
instead of about a thousand. Ingestion uses it as soon as the column exists;
readers accept both layouts and apply the same read-time gates to each.

Mainnet crawl topology bypasses Redis and sends `Cache-Control: no-store`.
SQL rechecks the proof marker/hash, clock order, source qualification and all
expiry bounds using the database clock. Active census IPs remain vertices even
without links; a fresh eligible advertised target is added with
`reachable=false` and unknown software/geography until independently observed.
IP pairs deduplicate across ports/collectors while preserving direction.
Public JSON uses synthetic IDs and never includes endpoint/IP or proof fields.

- `topologyAvailable=false`: missing schema/capability or expired snapshot.
- `topologyAvailable=true` with no links: a fresh supported empty observation.
- `edgeKind="advertised-address"`, `directed=true`: link meaning.
- `observedAt`: collector snapshot time, ISO 8601.
- `expiresAt`: earliest admitted evidence expiry; consumers must hide expired
  observations and refresh rather than continue showing old links.
- `truncated=true`: producer or public edge bound made output partial.
- `counts.reachable`: observed active IPs; legacy `counts.off`: advertised-only
  IPs. `degree` counts incident directed advertisements, not connection count.
- `betweenness` and `closeness`: null. Health/connectivity are not restored.

The browser defaults to geography, polls topology only while active, expires
its graph using `expiresAt`, and bounds force layout separately with explicit
displayed-subset counts. No new public route, URL variant or indexation policy
is introduced. The network routes retain their existing SSR/SEO policy.

## NU7 peer protocol

`crawler-nu7-protocol.patch` applies on top of `crawler-qualified-gossip.patch`
(source tree `a919348640c49ba1221ab14dc4d799993382b30a`) and sets the advertised
peer protocol to 170190, the NU7 mainnet value. Upgraded peers reject lower
versions after activation at block 3,543,405. The result is source
`acb3f1c428d6aa294cfebf136e59890eb0c45790`, tree
`f1f17699afb71075d61dcc66c911be0ba246c2f1`. The locked Linux build has SHA-256
`1e8bd482754ebac53605ab3f20bb0e4bc94566ac19a256ac465b525b8c1f00a4`.

## Known-address pruning

`crawler-prune-known-nodes.patch` applies on top of `crawler-nu7-protocol.patch`
(tree `f1f17699afb71075d61dcc66c911be0ba246c2f1`). The crawler kept every
address a qualified peer ever gossiped, and never removed any. After about nine
days a regional crawler held 45,093 addresses, used more memory than its
`MemoryHigh` limit and was throttled, and its random connection attempts hit
almost only dead addresses, so it verified no peers.

Each address now records when a chain-verified peer last advertised it. Once a
minute the crawler forgets addresses with no advertisement, attempt, connection
or verification for 6 hours. Seeds and anything connected, mid-attempt or
recently verified are kept. A hard cap of 25,000 addresses evicts the oldest
evidence first. The result is tree `6b689bd60f163698ae1abb21ec4ee2dbe9775516`;
the locked Linux build has SHA-256
`b249c54c8ce376aa1136e4bb3417d8803132c459fba9b08ce2b057745c74c2de`.

The crawler units no longer set `MemoryHigh`. A crawler past its cap is killed at
`MemoryMax` and restarted, rather than kept running while throttled.

## Release gates and rollback

1. Reconcile exact main/explorer commit, serving API and source configuration,
   collector source and executable hashes, Zakura executable, Rust parser pin
   and each running indexer artifact. Keep passive standby writers inactive.
2. Pass focused validator/store tests, actual PostgreSQL migration/route tests,
   UI tests, API contract generation checks, lint, typecheck and build. Build
   the exact Linux producer with locked dependencies and run a bounded isolated
   canary without gossip fanout. Record fresh source proof and receipt clocks,
   directed output and rejection behavior before replacing services.
3. Apply 039 with its two-second lock / thirty-second statement limits to the
   primary, verify API-role permissions and replica replay. Retain additive
   tables on rollback. Coordinate exact collector binary and API/ingester
   cutover; old collectors safely leave topology unavailable. No consensus
   node or indexer restart is required. Record any watchdog pause interval.
4. Verify both private RPC contracts and a natural five-minute ingester run.
   Reconcile private eligible receipts against public synthetic graph counts;
   confirm no target promotion, no endpoint leakage, expiry and unchanged
   census-v3 history/null incompatible trends. Check API/deep health and replica
   lag, and passive standby inactivity.
5. Verify latest GitHub Actions attempts and every affected Vercel project at
   the exact pushed commit until terminal; distinguish previews from production.
   Verify raw HTML metadata/H1 and hydrated Globe/Map/topology behavior. Record
   deployment facts in the canonical wiki and release log.

Rollback retains census-v3 proof gates and legacy graph quarantine. The prior
API/ingester ignores additive tables; restoring the prior collector makes the
new graph unavailable after expiry. Never restore old Flux-contaminated graph
rows, old count baselines or a fabricated connectivity score.

## Local and isolated Linux verification receipt

At 2026-10-23 01:04:32 UTC the exact producer above passed a locked Linux build,
18 crawler tests and 17 codec regressions. Candidate ELF SHA-256:
`54263b5e366533aeea98769f3e2c276071fc2721f54585b22ab1155a65bffeb1`.
A bounded seed-only direct canary observed one independently qualified source
and 319 advertised targets. Two snapshots one minute apart advanced generation
time without advancing the actual handshake, checkpoint proof or receipt time.
A separate native-SOCKS canary observed one qualified source and 386 advertised
targets. Both reported the exact marker and `gossip_truncated=false`, performed
one scheduler sweep with no discovery fanout, and exited successfully.

The isolated processes and private test listeners were removed. The running
production collector source, executable and processes remained unchanged.
These receipts validate the candidate, not a production rollout or a complete
network measurement. Fresh production ingestion, public graph/UI verification,
CI and exact-commit deployment checks remain release gates.
