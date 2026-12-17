# Transaction action counts (`transactions.orchard_actions`, `ironwood_actions`)

Proposal, not applied. The owner approves each rollout step.

**Release order:** store migration → source migration → backfill → verify →
API release. The API change (catalogue, guidance, MCP `sql_catalogue`) is merged
and deployed only after step 6 passes. Run steps 2–6 from the reviewed PR commit
before merging. Nothing in the API checks the store's columns at runtime, so this
order is the gate. An early API deploy would advertise columns that fail with
"column does not exist", or that are still NULL for most history.

## Rollback (written first; reverse order, each step safe on its own)

- **After the API release:** revert the API commit and wait for Deploy API to
  finish first. Then follow the steps below.
- **Before the API release:**
  1. On mainnet: `transaction-actions-source-v1-rollback.sql`. Then note
     `SELECT pg_current_wal_lsn();`.
  2. On the store, wait until apply has passed that LSN. The feed signal
     heartbeat moves it within seconds:
     `SELECT o.remote_lsn FROM pg_subscription s JOIN pg_replication_origin_status o ON o.external_id='pg_'||s.oid WHERE s.subname='ask_public_core_v1';`
  3. On the store: `DROP TABLE IF EXISTS analytics_meta.transaction_actions_backfill;` then
     `PGOPTIONS='-c zecblock.actions_source_rollback_lsn=<lsn>' psql -X -d ask_analytics -f transaction-actions-v1-rollback.sql`.
     It refuses until apply has passed the LSN. Dropping the columns while apply
     still holds changes that carry them would stop apply.
     It drops and re-creates `analytics_public.transactions`, `flows` and
     `transactions_query` with their original definitions and the same grants.
     Any other view that depends on them makes it fail without changing anything.
- **If the subscription disables itself at step 3:** the store lacked the
  columns. Run the source rollback, `ALTER SUBSCRIPTION ask_public_core_v1 ENABLE`,
  then `feed-recovery.md`.
- **Never run `REFRESH PUBLICATION`** for this change, forward or back: the table
  set does not change.

`test/v1/ask-logical-sync.test.js` (PG16, CI) covers these cases:
- the in-place re-publication: the relation stays `r` at the same LSN, with no
  re-copy, truncate or apply error;
- a reinserted row and an updated row arriving with their values;
- the backfill leaving no dirty height or summary day, and restoring the
  triggers to ALWAYS;
- a stale export never overwriting a replicated value;
- the refused unexpected trigger;
- the verification query being equal on both sides;
- the refused early destination rollback and the full rollback order;
- continued replication of the 13 columns afterwards.

## Dataset

### `transactions` (replicated `public.transactions`)

Two columns are appended to `analytics_public.transactions` and
`analytics_public.transactions_query` (published as `transactions`).
- **Meaning:** the number of Orchard (`orchard_actions`) or Ironwood
  (`ironwood_actions`) actions in one transaction. The unit is actions (an
  integer count), not zatoshis.
  - An action pairs one spend slot with one output slot. Either slot may be
    padding.
  - Actions are not payments, transfers, recipients or inputs/outputs of value,
    and they reveal no amounts.
  - Sapling spends/outputs, transparent inputs/outputs and Sprout JoinSplits are
    not counted.
- **Authority:** the indexer's own counts (`cipherscan-rust`, `models/transaction.rs`). On the source,
  `has_orchard` is `orchard_actions>0` and `has_ironwood` is `ironwood_actions>0`.
  The views therefore return 0 when the flag is false and the stored value when
  it is true. Only flagged rows need the backfill. A flagged row that is still
  NULL is unknown, never 0.
- **Coverage:** `transactions_query` excludes coinbase, as before.
  `analytics_public.transactions` includes coinbase, and a coinbase with Orchard
  outputs carries its count there.
- **Privacy:** the explorer's transaction and block APIs already return these
  counts. They are public transaction structure and add no address or amount
  data.
- **Published columns:** the 13 existing source columns plus
  `orchard_actions, ironwood_actions`.

## Evidence (read-only, as given for this change on 2026-12-15)

- Source `public.transactions.orchard_actions` (integer, default 0) and
  `ironwood_actions` (integer, not null, default 0) are fully populated.
  - 1,248,688 non-coinbase `has_orchard` rows and 563,166 `has_ironwood` rows all
    have actions>0. The first Ironwood row is at height 3,428,144.
  - No row has actions>0 without its flag.
- The current publication lists the 13 columns this change keeps. The store's
  `public.transactions` lacks both columns, and `ask-core-catalogue.js` removed
  the fields for that reason.
- Not yet measured: the export time and size, the per-batch backfill time, and
  the reader-limit runtime of a full-history daily Ironwood query. Steps 5–6 and 8
  measure them.

## Rollout (owner approval at each host step)

0. **Check the alerts.** `analytics-availability.py` reports healthy, with no
   `recovery_relations_drift` and no `reader_view_drift`. On the store, check
   free disk: the backfill leaves about 1.8M dead row versions in
   `public.transactions` until autovacuum.
1. **Do not merge yet.** Check out the PR commit on both hosts (or copy its
   `server/deploy/ask-analytics/transaction-actions*` files) and confirm CI's PG16
   job passed at that commit.
2. **Store migration:**
   `sudo -u postgres psql -X -d ask_analytics -f transaction-actions-v1.sql`.
   - It runs instantly: no rewrite.
   - On a lock timeout, rerun it; it changes nothing until it succeeds.
   - No grant changes for the reader. The new columns read 0 or NULL.
3. **Mainnet source migration:**
   `sudo -u postgres psql -X -d zcash_explorer_mainnet -f transaction-actions-source-v1.sql`.
   On the store, confirm all of the following:
   - `SELECT srsubstate FROM pg_subscription_rel WHERE srrelid='public.transactions'::regclass;`
     is still `r`;
   - `apply_error_count` and `sync_error_count` in `pg_stat_subscription_stats`
     are unchanged;
   - the subscription is still enabled;
   - new rows arrive with values:
     `SELECT count(*) FILTER (WHERE orchard_actions IS NOT NULL) FROM public.transactions WHERE block_height > <tip at step 3>;`
   Do not run `REFRESH PUBLICATION`. The recovery pins and `expected_relations`
   are unchanged because the table set is the same.
4. **Stage the export.** Do this after step 3. A row written before step 3
   reaches the store without values, and this export covers it.
   - On the store:
     `CREATE UNLOGGED TABLE analytics_meta.transaction_actions_backfill(txid text PRIMARY KEY,block_height bigint NOT NULL,orchard_actions integer,ironwood_actions integer);`
     (no grants).
   - Stream it, without a file:
     `ssh zcash-mainnet "sudo -u postgres psql -X -d zcash_explorer_mainnet -c '\copy (SELECT txid,block_height,orchard_actions,ironwood_actions FROM public.transactions WHERE has_orchard OR has_ironwood ORDER BY block_height,txid) TO STDOUT'"`
     piped into
     `sudo -u postgres psql -X -d ask_analytics -c '\copy analytics_meta.transaction_actions_backfill FROM STDIN'`
     on the store.
   - Then run
     `CREATE INDEX ON analytics_meta.transaction_actions_backfill(block_height); ANALYZE analytics_meta.transaction_actions_backfill;`
     and record the row count and `min/max(block_height)`.
5. **Backfill in bounded batches:**
   `sudo -u postgres psql -X -d ask_analytics -v lo=<lo> -v hi=<hi> -f transaction-actions-backfill-v1.sql`.
   - **What one run does:** it updates only flagged rows of that height range
     whose value is still NULL, so live values win. It finishes in one short
     transaction.
   - **Measure first:** time the first range of 10,000 heights under
     `/usr/bin/time -v`. Then loop over `min..max` in steps of 10,000 with
     `sleep 1` between runs, and stop at the first error.
   - **Resuming:** rerun the failed range. A range that already ran changes
     nothing.
   - **Triggers:** inside each transaction, the file disables the store's row
     triggers on `public.transactions` (admission dirty heights, activity/flow
     and address summary dirty days) and re-enables them as ALWAYS.
     - Otherwise every touched height would be marked dirty: about 1.8M rows,
       at 200 heights per admission run. Admission would hold for days and the
       summaries would hide all history.
     - An action count changes nothing those triggers protect.
     - The disable is never visible to other sessions. The lock makes the apply
       worker wait for the batch, and readers are not blocked.
     - The file refuses if any other row UPDATE trigger exists.
6. **Verify, then drop the staging table:**
   - Pick `H` a few blocks below `SELECT covered_through FROM analytics_meta.sync_state`.
   - Run `psql -X -d <db> -v through=H -f transaction-actions-verify.sql` on
     mainnet and on the store.
   - Pass criteria:
     - every column is equal on the two sides;
     - `flagged_missing=0` and `unflagged_nonzero=0`;
     - `orchard_txs_with_actions=orchard_txs` and
       `ironwood_txs_with_actions=ironwood_txs`;
     - `orchard_txs`≥1,248,688, `ironwood_txs`≥563,166 and
       `first_ironwood_height`=3,428,144.
   - On the store, with `SELECT ready FROM analytics_public.coverage` true:
     `SELECT count(*) FROM analytics_public.transactions WHERE orchard_actions IS NULL OR ironwood_actions IS NULL;`
     must be 0.
   - Only then:
     `DROP TABLE analytics_meta.transaction_actions_backfill;`
   - **If a row is still NULL:** rerun steps 4–5 for its height range. A
     transaction committed while the publication changed could have been
     decoded with the old column list.
7. **Check the target query as the reader, at the reader's limits.** Run
   `BEGIN READ ONLY; SET LOCAL temp_file_limit='16MB'; SET LOCAL work_mem='1MB'; SET LOCAL statement_timeout='30s'; SET LOCAL ROLE ask_public_reader;`
   then:
   `SELECT to_char(to_timestamp(timestamp),'YYYY-MM-DD') AS day, sum(ironwood_actions) AS ironwood_actions, count(*) FILTER (WHERE ironwood) AS ironwood_txs FROM analytics_public.transactions_query WHERE height>=3428144 GROUP BY 1 ORDER BY 1;`
   Record the runtime. If it exceeds the 3 s quick limit, it runs as a queued
   query (30 s).
8. **API release:** merge the PR. Deploy API publishes the columns in the
   website guidance and in MCP `sql_catalogue`.
   - The worker needs no change for SQL: the research compiler checks tables,
     not columns.
   - Deploy the worker build of the merge commit as well, so v2 relational
     plans accept the two fields.
   - Then confirm `sql_catalogue` lists `orchard_actions, ironwood_actions` for
     `transactions`.
   - Run the step 7 query through MCP `sql_query`.

## What to watch

- **Apply lag and errors:** after steps 3 and 5, watch `pg_stat_subscription`
  and `pg_stat_subscription_stats`. A batch holds `SHARE ROW EXCLUSIVE` on
  `public.transactions` for its duration, so apply waits that long.
- **Admission:** `zecblock-ask-admission` keeps reporting `verified`.
  `analytics_meta.dirty_heights` does not grow during the backfill. Ordinary
  replicated changes still add rows there after it.
- **Triggers:** after the backfill, every non-internal trigger on
  `public.transactions` shows `tgenabled='A'`.
- **Bloat:** watch `pg_stat_user_tables.n_dead_tup` for `public.transactions`
  until autovacuum clears it.
- **Provisioning:** a store built after this change must have both columns on
  `public.transactions` before its subscription copies the table. The publication then carries 15 columns. A resnapshot
  under `feed-recovery.md` copies the values directly and needs no backfill.
