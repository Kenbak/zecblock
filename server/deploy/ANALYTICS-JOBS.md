# UTXO analytics and signal notifications

`compute-utxo-age.js` writes completed UTC days only. Its default run recomputes
seven completed days, recovering missed runs and recent reorg changes. Use
`--days=N` (1–366), or `--from=YYYY-MM-DD --to=YYYY-MM-DD`; today/future dates
and invalid ranges fail before opening the database. Existing rows are replaced
atomically only after both read queries succeed and their source block is still
canonical on the primary.

The job reads one repeatable-read snapshot on the configured replica (or primary
when no replica is configured). It aggregates current unspent outputs once using
the existing partial index, then reconstructs historical balances from indexed
recent spending inputs/current output links. Lateral index lookups also prevent
poor cardinality estimates from producing full-history hash joins. Daily cohorts preserve zatoshis and
counts as integers. Day windows are [UTC midnight, next UTC midnight); HODL ages
are measured at the last included second. CDD is in ZEC-days; average dormancy is
in days. No new index, table, migration or global database tuning is required.

The routine job uses a bounded 180-second statement/185-second client deadline.
Explicit rebuilds longer than seven days have 600/605-second read deadlines;
use a 1,500-second process limit for those one-off rebuilds. Both use 64 MB
work memory per operation and at most two parallel workers for reads. Primary
snapshot writes have a 30-second statement deadline. Keep the existing external
flock and add a 600-second process timeout to the UTXO cron command. Do not run
multiple backfills concurrently or bypass the advisory lock (839302).

After deploying the reviewed main revision to the job host, run from
`server/jobs` with the existing NODE_PATH/environment:

```sh
node compute-utxo-age.js --from=2026-08-17 --to=2026-09-08
```

This example repairs the first-to-last missing dates found on September 9. A
larger rebuild can correct earlier partial-day snapshots as well. Check row dates,
bucket sums, replication health, and both `/api/valuation/hodl-waves` and
`/api/valuation/dormancy`; these reads have a ten-minute cache. Invalidate only
the corresponding valuation cache keys after a repair, never flush Redis. The
two API endpoints expose `date` as a UTC `YYYY-MM-DD` string and exclude the
incomplete current UTC day, independently of the server/session timezone.

## Revived supply (migration 052)

`utxo_age_daily` gains `revived_1_2y_zat`, `revived_2_3y_zat`,
`revived_3_5y_zat` and `revived_gt_5y_zat`: integer zatoshis of transparent
outputs (value > 0) spent on that UTC day at least 365 whole UTC days after
their creation day, split at 365, 730, 1095 and 1825 days. Age is spent day
minus created day, the same day arithmetic as the HODL bands; a future-dated
creation (backward header timestamp) is never revived. NULL means not computed
yet, never zero. Change outputs, consolidation and self-transfers count, so the
value is old outputs moving, not proof of selling.

Both writers fill the columns once they exist, and write the original twelve
columns until then; `compute-utxo-age.js` and `backfill-analytics-history.js`
probe `information_schema` once per run. `/api/valuation/dormancy` reads the
columns through `to_jsonb`, so it returns null revived fields (not an error)
before the migration. Deploy order therefore does not matter, but the chart
stays empty until data exists:

1. Apply `server/deploy/migrations/052_utxo_age_revived_supply.sql` on each
   network with `node server/deploy/release/migrations.js apply --network <name> --version 52`.
   It is a no-op where `utxo_age_daily` is absent and safe to re-run.
2. Deploy the API and jobs. The next daily run fills the last seven days.
3. Backfill history with the revived-only mode. It updates only the four
   revived columns of existing rows (never HODL bands, CDD or dormancy), reads
   only spends inside the window, and reports dates that have no row:

```sh
node compute-utxo-age.js --revived-only --from=2016-10-28 --to=2017-01-25
```

   Use windows of about 90 days (the read deadline is 600 seconds) and run
   them one at a time under the same advisory lock and flock as the daily job.
4. Check that no completed date has NULL revived columns, then invalidate only
   the `zcash:valuation:v4:dormancy:*` cache keys.

The Ask `utxo_daily` dataset publishes a reviewed column list, so these columns
are not replicated to the analytics store until a separate feed change.

Signal jobs read `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` from their existing
job environment or `server/signals/.env` (falling back to `server/api/.env`). Store
credentials only on the server with restricted permissions; never in Git. Do
not infer a destination from a different service's credentials without confirming
where these reports belong. Both legacy and V3 senders validate configuration,
apply a 15-second HTTP deadline and reject HTTP/Telegram API failures. They never
log credential-bearing URLs. `node server/signals/notify.js --check` verifies the
bot and chat with getMe/getChat without sending a message. The [V3 paper worker](README.md#v3-paper-trading)
runs hourly at :45 UTC. It stores a report alongside the daily settlement
and records a delivery receipt only after Telegram accepts the message.

Tests: `npm run test:server-regressions`. Set `TEST_UTXO_DATABASE_URL` to a
**disposable superuser-enabled PostgreSQL instance** to run the real SQL/oracle
and atomic-write integration tests; they create/drop an isolated fixture database.
CI provides a disposable PostgreSQL 16 service. No fixture test targets production.

## October 1, 2026 coordinated ZecBlock release

The owner selected the ZecBlock redesign release for the analytics API, chart
ranges, and daily valuation-job changes. Keep these together on
`codex/zecblock-assay-rebrand`; the earlier main-only
`new/analytics-history-release` branch is not a separate deployment plan.

Mainnet migration 028 and the staged replay are already installed. The
2026-09-29 06:58 UTC check found all 3,623 completed days from 2016-10-28 through
2026-09-28; the latest completeness run passed source and replay checks. Keep the
existing guarded catch-up/refresh timers running until release. Do not restart
or repeat the genesis replay just to publish the frontend/API.

At cutover, reconcile the final redesign with current production main and the
actual running API/job revisions, retaining intervening security fixes. Verify
migration 028 and API-role grants on each target network before enabling new
readers; mainnet completion does not establish testnet readiness. Deploy the
reviewed API and daily valuation job before enabling the matching chart frontend
within the same release window. Verify the installed worker source/drop-ins and
locks before transitioning from the staged worker; never run duplicate writers.
Check completeness, all-history API results, chart ranges, and indexing/replica
health at the exact deployed revision. Preserve the completed data on rollback.
The exact October 1 cutover time and final deployment acceptance remain open.

## Genesis analytics replay (migration 028)

Apply canonical Rust migration `028_analytics_history.sql` before deploying API
readers. `backfill-analytics-history.js` reconstructs completed UTC days from
indexed output creations and canonical transparent spends. It requires a physical
read replica: there is deliberately no primary fallback. Each day commits its
checkpoint, HODL/CDD data, transparent cost basis, mining pool block counts and
miner destinations together. All-history hashrate-share reads these daily block
counts instead of running attribution regexes across the entire block table.
Migration 067 adds `mining_pool_details`: blocks, fees and first/last block time
per named payout address or coinbase tag for the same day. All-time pool
distribution and ranking add these days up and read only later blocks. After
applying it, fill earlier days once with
`node server/scripts/backfill-mining-pool-details.js --apply` (dry run without
the flag). After a change to the pool registry, rebuild the affected days with
`repair-mining-attribution.js`, which updates both columns.
Zatoshi cohorts and creation-price multiplication use integer arithmetic; USD
prices have four decimals. SOPR is total spent ZEC valued at spending-day price
divided by the same outputs valued at creation-day prices. It is null without a
positive denominator. Shielded notes and individual purchase prices are unknown.
Average dormancy remains the arithmetic mean age per positive-value spent output,
not a value-weighted mean. Miner destination cohorts use their latest observed
spend/labels; they are not proof of sales or point-in-time historical labels.

The checkpoint has a canonical daily block anchor and compact JSON aggregate
creation-day cohorts. Header timestamps can move backward: a future-dated
creation already spent is stored as a pending debit, excluded from holdings,
and canceled on its creation date. Negative timestamp ages are clamped to zero;
SOPR still uses the actual creation-date price. These are header-date snapshots,
not a claim that timestamps define monotonic chain order. Repairs propagate
forward when a prior checkpoint is newer. No transaction identifiers or private wallet data are added.
MVRV retains a separately named shielded-flow model (`pool_realized_cap_daily`,
`server/lib/pool-basis.js`). It replays every canonical transaction that changes
a shielded pool, including shielded coinbase, in height/index order from the
per-pool value balances (Sprout, Sapling, Orchard, Ironwood). Value leaving a pool
takes that pool's average modeled cost; value entering a pool is funded first by
value leaving other pools in the same transaction (pool-to-pool migrations keep
their cost) and otherwise costs the UTC-day price. Unknown (NULL) value balances
fail the run. `shortfallZat` in the job log counts value that left a pool beyond
its modeled balance; it should be 0 with complete source data. A `--rebuild`
replaces every row, including retired pseudo-pool rows such as `mixed`. Pre-model dates expose daily
prices and reconstructed transparent data without manufacturing a shielded basis.
The old current-transparent-balance scaling job has been replaced; `--today-only`
now refreshes the last seven *completed* days and `--all` consumes available
validated daily checkpoints. No changes are made to consensus/indexer tables.

Start with the default read-only single-day preview, then an applied pilot:

```sh
NODE_PATH=server/api/node_modules node server/jobs/backfill-analytics-history.js
NODE_PATH=server/api/node_modules node server/jobs/backfill-analytics-history.js --apply --max-days=3 --pause-ms=10000
NODE_PATH=server/api/node_modules node server/jobs/check-analytics-completeness.js
```

Operational bounds: one reader and one writer; reads use 20-second statement
limits, 16 MB work memory and no parallel workers; writes have a five-second
statement limit and one-second lock timeout. Existing UTXO and miner-destination
advisory locks plus a replay lock prevent overlap. Health gates check host load
(maximum 0.5 per CPU), indexed tip/heartbeat (600 seconds), indexer lag (three
blocks), replica lag (five indexed blocks or 16 MiB WAL). Source/price mismatches and reorgs stop the run without advancing the failed day. Timed-out creation/spend queries subdivide
within the same read snapshot, down to one-hour windows; a timeout at that
bound stops without advancing. There are no
service restarts or indexer writes in the replay. Checkpoints resume missing
calendar days and missing derivatives. A daily refresh recomputes the latest seven
completed days after the historical queue is caught up.

The provided systemd history timer resumes 120-day batches with ten-second pauses
and five-minute rests; the refresh timer runs at 06:30 UTC. Install only on the
active mainnet primary after a reviewed pilot and migration. Keep standby writers
inactive. Both log completeness reports and failures to journald. Incomplete
historical coverage is expected while the initial queue runs; source gaps must be
investigated, never filled with zero or interpolated. The completeness report also
surfaces privacy/price/MVRV gaps and staleness; upstream inputs need their own
source-specific recovery and are not fabricated by this replay. Changed daily
values invalidate only the relevant Redis chart families, never the whole cache.

Disable the two timers and stop only their analytics services to pause. Already
committed days are retained; a running PostgreSQL transaction rolls back on
termination. Resuming uses persisted checkpoints, not a guessed height watermark.

Release dependencies: retire the old current-balance-scaling `compute-mvrv.js`
by deploying the replacement with the backend release. The hourly
`cipherscan-prices.service` runs the pool refresh and MVRV calculation. Do not restart an indexer to
install SQL-only migration 028. Mainnet is the only enabled replay target;
testnet needs its prerequisite analytics tables before these API readers/jobs.

## Shielded pool sources (migration 048)

`server/deploy/migrations/048_shielded_pool_sources.sql` (mainnet, testnet) adds
`shielded_pool_source_daily` (UTC day × pool × direction × category × detail,
exact zatoshi `bigint`, with transaction counts) and `shielded_pool_source_state`.
Classifier, writer and reader: `server/lib/pool-sources.js`. Every zatoshi of each
pool's value balance lands in exactly one row, so per pool and day
`sum(in) - sum(out)` equals the exact net change from canonical transactions.
Requires the authoritative `transactions.value_balance_sprout` (Rust migration
041 plus `repair-sprout-fees`); confirm it on a network before rebuilding there.

Install order:

1. Apply migration 048 on the primary: `node server/deploy/release/migrations.js apply --network mainnet --version 48`
   (and testnet). Deploys with `ENFORCE_MIGRATIONS=true` hold the previous
   release until 048 is recorded on each network.
2. `cd server/jobs && node refresh-pool-sources.js --rebuild` (primary, advisory
   lock 839321). Reads every canonical pool-moving transaction from the first
   indexed block in UTC-day batches (`--batch-days=N`, default 7). Resumable:
   rerun the same command after an interruption.
3. Cron the incremental run every 10 minutes: `node refresh-pool-sources.js`.
4. Check: for a few days, compare per-pool `sum(in) - sum(out)` with the
   negated sum of that pool's `value_balance_*` over the same day's canonical
   transactions; they must match exactly.

Until step 2 completes, `/v1/shielded-pools/sources` returns 503. The
incremental run re-reads from the UTC day before the last covered block through
today, and from 1000 blocks earlier when the stored tip hash changed. A change
to exchange-category `address_labels` is repaired in place (migration 049
stores the label snapshot): only pool-moving transactions touching changed
addresses are re-classified, the old classification subtracted and the new one
added in one transaction, up to 200,000 transactions. A change of
`CLASSIFIER_VERSION` or the registry's funding-stream addresses
(`server/api/mining-pools.js`) stops incremental writes and marks reads stale
until `--rebuild`. Apply migration 049 before deploying the label repair; the
first incremental run then writes the snapshot from the live labels.

Measured locally (2026-11-26, PostgreSQL 14, laptop SSD) on a synthetic fixture
of 103,680 blocks and 300,000 pool-moving transactions with 600,000 inputs:
full rebuild 7.7 s in 7-day batches (about 39,000 transactions per second),
writing 210 daily rows; incremental run over 3 days 0.5 s; 30-day API read
4 ms. The rebuild only reads chain tables and writes one transaction per batch.

## Post-quantum flow summary (migration 057)

`server/deploy/migrations/057_post_quantum_flow_summary.sql` (mainnet, testnet)
adds per-block Bonsai (NU8) summaries behind `/api/quantum/stats`:
`post_quantum_flow_blocks` (one row per summarised block: Bonsai transactions,
bytes, non-coinbase fees), `post_quantum_flow_amounts` (per block, flow kind and
shielded pool: exact zatoshis and transaction count),
`post_quantum_legacy_sources` (legacy addresses that moved value into Bonsai,
per block) and `post_quantum_flow_state`. Classifier:
`server/api/lib/post-quantum-flows.js`; writer and reader:
`server/lib/post-quantum-flow-summary.js`. Rows are keyed by
`(height, block_hash)` and read joined to `blocks`, so a reorged block stops
counting at once and its replacement is classified live until summarised.

Requires the indexer's Bonsai indexes (Rust migration 054,
`idx_transaction_outputs_bonsai_history`); the job exits with an error until
they exist, since without them finding Bonsai rows scans every output.

Install order:

1. Apply migration 057 on the primary: `node server/deploy/release/migrations.js apply --network mainnet --version 57`
   (and testnet).
2. Cron `cd server/jobs && node refresh-post-quantum-flows.js` every 2 minutes
   (advisory lock 839330). Before the first Bonsai coin each run only checks
   that none exists (an index lookup); the summary then starts 100 blocks below
   the first Bonsai coin, so a reorg or a devnet rebuilt from a copied chain
   cannot leave Bonsai blocks below its coverage.
   Every run summarises the canonical blocks without a row, from 100 blocks
   below the summarised tip through the tip, at most 20,000 blocks per run
   (`--max-blocks=N`).

Until the first run the API classifies every Bonsai transaction live, which is
free before NU8 but grows with the Bonsai history; install the job before NU8
activates. Afterwards the API sums the summary and classifies live at most 150
unsummarised blocks; with more (first build in progress, job stopped) it omits
`flows` and `migration`, and the page shows flows as unavailable. A change to
the classifier must bump `VERSION` in the store; the next run deletes the
summary and rebuilds it.

## Quantum-exposure daily snapshot (migration 062)

`quantum_exposure_daily` holds one row per UTC day: the exposed transparent
balance at the tip (the set behind `/api/transparent/exposed/summary`), with
its exchange-labelled part, the part idle five years or more, and the full
breakdown (`breakdown jsonb`). `/api/quantum/exposure` serves the latest row's
breakdown (the live scan takes ~15 s on mainnet, measured 2026-12-16, and is
only a fallback before the first snapshot). `/api/quantum/daily` returns the
rows as `exposure`; `/quantum` shows the change since the first day once two
days exist. History starts at the first run; there is no backfill.

1. Apply migration 062 on the primary: `node server/deploy/release/migrations.js apply --network mainnet --version 62`
   (and testnet).
2. Cron `cd server/jobs && node snapshot-quantum-exposure.js` hourly (advisory
   lock 839331). Each run scans the exposed addresses once (the same query as
   `/api/quantum/exposure`) and replaces the current day's row, so a completed
   day keeps its last snapshot.

## Exchange flows (migration 046)

`server/deploy/migrations/046_exchange_flows.sql` adds `exchange_flows` (one row
per classified deposit or withdrawal of a labelled exchange or custodian),
`exchange_flow_daily` (UTC day × entity), `exchange_flow_state` and
`exchange_flow_labels`. Exact zatoshi `bigint`. Classifier:
`server/lib/exchange-flows.js`; writer and readers: `server/lib/exchange-flow-store.js`.

Install order:

1. Apply migration 046 on the primary.
2. `cd server/jobs && node refresh-exchange-flows.js --rebuild` (primary,
   advisory lock 839320). Resumable: rerun the same command after an
   interruption. `--batch-blocks=N` sets the batch size (default 20000).
3. Cron the incremental run every 5 minutes:
   `node refresh-exchange-flows.js`.

Until step 2 completes, `/v1/exchange-flows/daily` returns 503 and the bot posts
nothing. The incremental run re-reads the last 100 blocks, removes rows whose
block hash is no longer canonical within the 1000-block reorg bound, and rewinds
1000 blocks when the stored tip hash changed. A label change re-classifies only
transactions touching the changed addresses (up to `--max-affected`, default
100000); above that, rows keep the stored label map, read as stale, and need
`--rebuild`. Bump `CLASSIFIER_VERSION` when classification changes; stored rows
then read stale until a rebuild.

Measured locally (2026-11-22, PostgreSQL 14, laptop SSD) on a synthetic fixture
of 3.6M blocks, 2,052 exchange labels, 400k labelled transactions and 5.7M
`address_transactions` rows: full rebuild 39 s with 20k-block batches (181
batches) and 27–31 s with 100k-block batches, writing 299,592 events (189 MB with
indexes, 23,570 daily rows); incremental runs 0.07–0.14 s; retroactive repair of
one wallet (6,618 transactions) 10 s; bot rank and 24h net 0.57 s; all-history
daily API read 43 ms. Production `address_transactions` and leg tables are far
larger, so expect index probes to cost more there.
