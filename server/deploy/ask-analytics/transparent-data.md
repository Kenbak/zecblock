# Transparent inputs and outputs, and transaction details

Applied on 2026-12-29. The owner approves each host step of any further change.

Adds to the analytics store, through the existing `ask_public_core_v1` feed:

- `transparent_outputs` and `transparent_inputs`: every transparent output and
  input (replicated `transaction_outputs`, `transaction_inputs`).
- Seven columns on `transactions`: `version, expiry_height, inputs, outputs,
  sapling_spends, sapling_outputs, sprout_joinsplits`.

Consumers: the open data export, then Zift and MCP (last section).

## Rollback (written first; reverse order, each step safe on its own)

1. If applied: `REVOKE ALL ON analytics_public.transparent_outputs_query,analytics_public.transparent_inputs_query,analytics_public.transparent_counts_query FROM ask_public_reader;`
   Restore the previous exporter first, since it reads these views.
2. Mainnet: `transparent-source-v1-rollback.sql`.
3. Store: `ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH (copy_data=false);`
   This also ends a copy that is still running.
4. Store: `transparent-v1-rollback.sql`. It refuses while either table is subscribed.
5. Restore the recovery config and state copies from step 7 of the rollout.
6. Mainnet: `transaction-details-source-v1-rollback.sql`, then note
   `SELECT pg_current_wal_lsn();`.
7. Store, once apply has passed that LSN:
   `DROP TABLE IF EXISTS analytics_meta.transaction_details_backfill;` then
   `PGOPTIONS='-c zecblock.details_source_rollback_lsn=<lsn>' psql -X -d ask_analytics -f transaction-details-v1-rollback.sql`.

**If the subscription disables itself:** run the source rollback of the step that
caused it, `REFRESH PUBLICATION WITH (copy_data=false)` if tables were added,
`ALTER SUBSCRIPTION ask_public_core_v1 ENABLE`, then `feed-recovery.md`.

`test/v1/ask-logical-sync.test.js` (PG16, CI) runs both migrations, the backfill,
the copy, a spend update, a reorg, the verification query and the full rollback
between two real clusters.

## Data

- **Outputs:** `txid, output_index, height, timestamp, address, value, script_type, coinbase`.
  `address` is NULL when the script has none (P2PK, bare multisig, data).
- **Inputs:** `txid, input_index, height, timestamp, prev_txid, prev_output_index, address, value`.
  `address` and `value` are those of the spent output. Coinbase inputs spend
  nothing, are not stored on the source and are absent here.
- **Spent state is not replicated.** It changes; an output is spent when an input
  names it. The source still sends an update when an output is spent, which
  rewrites the same values on the store.
- **`transparent_counts_query`** (exporter only): one row per transaction with the
  counts parsed from the transaction itself. Every exported file must match them.
- **`expiry_height`** is NULL before Overwinter (height 347,500).
- **Private:** scripts, sequence numbers, spent state and row timestamps.

## Evidence (read-only, mainnet, 2026-12-29)

- About 191M output rows and 164M input rows. In eight 2,000-block ranges, rows
  equal `vout_count` and `vin_count` (minus coinbase) exactly.
- All 19,375,748 transactions have version, input, output, Sapling and Sprout
  counts. `expiry_height` is NULL for 3,457,487, all at or below height 347,499.
- The busiest 1,000 blocks sampled (243,000 to 243,999, 392,652 outputs) read in
  0.73 s under the reader's memory limits, with no temporary files.
- Store: 905 GB free. Estimated growth 100 to 150 GB, plus the space
  `transactions` needs for its rewritten rows.
- Admission checks only the core tables, so existing datasets stay available
  while the new tables copy. A failed copy would disable the subscription.
- Measured: backfill 20 minutes, copy about 30 minutes, whole-chain verification
  11 minutes (all columns equal), full export 75 minutes with a 12 GB peak that
  includes file cache, 12 GB published. The publish job needed more than 4 GB.

## Rollout (owner approval at each host step)

Use the reviewed PR commit on both hosts, with CI's PG16 jobs green. Start after
03:30 UTC's export has finished.

0. **Check:** alerts healthy, source guard clear, over 500 GB free on the store
   and 256 GB on mainnet. Disable the open data timer until step 10.
1. **Store:** `transaction-details-v1.sql`.
2. **Mainnet:** `transaction-details-source-v1.sql`. Do not run
   `REFRESH PUBLICATION`. Confirm `public.transactions` is still `r`, errors are
   unchanged and new rows arrive with `vout_count`.
   A lock timeout (autovacuum) changes nothing; run it again.
3. **Stage the backfill.** On the store:
   `CREATE UNLOGGED TABLE analytics_meta.transaction_details_backfill(txid text PRIMARY KEY,block_height bigint NOT NULL,version integer,expiry_height integer,vin_count integer,vout_count integer,sapling_spend_count integer,sapling_output_count integer,sprout_joinsplit_count integer);`
   Once the standby has replayed step 2, stream from it, compressed, into `\copy`:
   `COPY (SELECT txid,block_height,version,expiry_height,vin_count,vout_count,sapling_spend_count,sapling_output_count,sprout_joinsplit_count FROM public.transactions ORDER BY block_height) TO STDOUT`.
   Then index `block_height` and `ANALYZE`.
4. **Backfill** with `transaction-details-backfill-v1.sql`, 5,000 heights at a
   time with `sleep 1` between. Time the first range before looping. Stop at the
   first error; a range can be run again. All 19.4M rows are rewritten once.
   Then drop the staging table and `VACUUM (ANALYZE) public.transactions`.
   Confirm no row has a NULL `vout_count`.
5. **Store:** `transparent-v1.sql`. **Mainnet:** `transparent-source-v1.sql`.
6. **Copy:** `ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH (copy_data=true);`
   The two tables copy one after the other. Watch `pg_stat_progress_copy`, free
   disk on both hosts and the WAL kept by the sync slot on mainnet. The source
   guard drops a slot at 48 GiB: run rollback steps 2 to 4 at 32 GiB.
7. **Recovery repin:** add both tables (26 relations) through `feed-recovery.md`.
   `recovery_relations_drift` until then is expected.
8. **Verify:** `transparent-verify.sql` on the standby and the store, for the
   whole chain in ranges. All columns equal, gaps and missing counts 0.
9. **Worker and admission build** at the PR commit, then restart. Confirm a live
   `sql_query` works, **only then** apply `transparent-grant-v1.sql`, confirm
   there is no `reader_view_drift` and run a `sql_query` again.
10. **Export:** install the exporter, run it without publishing, check the size
    and memory, publish, then enable the timer.
11. **Merge the PR.** It adds the tables to the dataset page, so it goes last.

## Zift and MCP

Applied on the store after step 10, additive, no source change:

1. `transparent-index-v1.sql`: index on `transaction_inputs(prev_txid,prev_vout)`
   and corrected row statistics. It builds without blocking replication and
   raises the temporary file limit for its own session.
2. `transparent-inputs-view-v1.sql`: the same rows and columns through a plain
   join, so a `prev_txid` filter uses that index.
3. Worker build that lists both datasets, then a live `sql_query` on each.

Rollback: previous worker build, `transparent-inputs-view-v1-rollback.sql`, then
`transparent-index-v1-rollback.sql`. The export works with either view.

Measured on the store on 2026-12-29 under the reader's 1 MB sort memory: one
output's spend 5 ms, one day of outputs 0.9 s, one day of inputs 0.2 s, seven
days of outputs 3.3 s, one 1,000-block export slice 0.2 s. The 3 s interactive
and 30 s background limits bound every longer question. A bound written as a
subquery is not passed into the view and scans the table, so the guidance asks
for numbers or dates.
