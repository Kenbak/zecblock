# Post-quantum datasets (batch 7)

Applied 2026-12-17 (steps 0–10, explorer a6c37c09). The owner approves each rollout step.
`quantum_exposure_daily`, `post_quantum_blocks`, `post_quantum_sources` and
`post_quantum_transactions` ship `published:false` in
`lib/ask/research-catalogue.js` until step 11. `value_pools_daily` gains `fdldf`
through `value-pools-v4.sql`; the catalogue lists the column only in the
publish PR.

## Rollback (written first; reverse order, each step safe on its own)

- **Before step 11:**
  0. Revoke the reader grant first if applied: `REVOKE ALL ON analytics_public.quantum_exposure_daily_query,analytics_public.post_quantum_blocks_query,analytics_public.post_quantum_sources_query,analytics_public.post_quantum_transactions_query FROM ask_public_reader;`
  1. Re-deploy the previous worker drop-in and restore the admission backup taken at step 7.
  2. Restore the recovery config/state backups from step 5 (see `feed-recovery.md`, "Adding a replicated table").
  3. On mainnet: `post-quantum-source-v1-rollback.sql`.
  4. On the store: `ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH (copy_data=false);`
  5. On the store: `post-quantum-v1-rollback.sql`. It refuses while any of the five tables is still subscribed.
  6. If applied: `value-pools-v4-rollback.sql` (re-creates the v3 view and its grant in one transaction).
- **After step 11:** revert the publish PR first, re-deploy the previous worker build, and restore the previous `analytics-availability.py` and `query-load.py`. Then follow the steps above.
- **If the subscription disables itself at step 4:** run the source rollback, `REFRESH PUBLICATION WITH (copy_data=false); ENABLE`, then `feed-recovery.md`.

No existing dataset reads the new tables. `test/v1/ask-logical-sync.test.js` (PG16, CI) exercises:
- the copy and the reviewed column lists (private columns and the job state table stay behind);
- a flow-job rewrite of a height and an hourly exposure upsert arriving through replication;
- a reorged summary row that never appears;
- admission readiness and the reader grant;
- the refused early destination rollback and the full rollback order.

`test/v1/ask-research-post-quantum.test.js` runs the views on PostgreSQL (the flow pivot, unknown `from_exposed`, the exposure split, coverage gating, and `fdldf` in v4).

## Datasets

All amounts are integer zatoshis. Rows of a block count only while its `(height, hash)` is canonical on the store, so a reorged block drops out before the explorer's job rewrites it.

### `quantum_exposure_daily` (replicated `quantum_exposure_daily`, migration 062)

`date, height, exposed, addresses, outputs, exchange, exchange_addresses, mining, other_labelled, unlabelled, idle_lt_1y, idle_1_3y, idle_3_5y, idle_5y_plus`

- **Source:** `server/jobs/snapshot-quantum-exposure.js` (hourly at :17). One row per UTC date from 2026-12-16; the job replaces the current date's row, so a completed date keeps its last snapshot.
- **Meaning:** the same set as `/v1/transparent/exposed/summary` (reusable addresses with a spend or a published key, plus unspent P2PK and bare-multisig outputs).
  - The holder columns come from `breakdown.byEntity` and sum to `exposed`. Addressless outputs and unlabelled exchange wallets count as unlabelled.
  - The idle columns come from `breakdown.byIdle` (`addresses.last_seen`, or the output's block time) and sum to `exposed`.
- **Private:** `captured_at` (job bookkeeping). `exchange_zat` and `idle_5y_zat` duplicate values in `breakdown`; they are not replicated.

### `post_quantum_blocks` (replicated `post_quantum_flow_blocks`, `post_quantum_flow_amounts`, `post_quantum_legacy_sources`, migrations 057/059)

`height, timestamp, bonsai_transactions, bonsai_bytes, bonsai_fees, from_shielded, from_legacy, from_exposed, from_mining, to_shielded, to_legacy, to_fee`

- **Source:** `server/jobs/refresh-post-quantum-flows.js` (every 2 minutes) with the classifier in `server/api/lib/post-quantum-flows.js`. One row per summarised canonical block from 3,684,900. The job re-checks the last 100 blocks and rewrites their rows; a classifier version change rebuilds all rows.
- **Meaning:** the same per-block totals `/v1/quantum/stats` and `/v1/quantum/daily` add up. The amounts are pivoted from `post_quantum_flow_amounts` by `kind`; shielded pools are summed (the per-pool split stays in the source).
  - `from_exposed` sums the block's legacy sources with `key_was_exposed`.
  - `from_exposed` is NULL if any of those amounts is NULL.
- **Plan:** each block's lookups use the primary key through `OFFSET 0` lateral subqueries (the `value-pools-v3.sql` lesson), so nothing is hash-joined under the reader's `work_mem`. Cost grows linearly with summarised blocks, about 3,456 a day.

### `post_quantum_sources` (replicated `post_quantum_legacy_sources`)

`height, timestamp, address, amount, key_was_exposed`

- **Meaning:** each transaction's `fromLegacy` is apportioned exactly over its legacy input addresses (largest remainder). Per block, the amounts sum to `post_quantum_blocks.from_legacy`.
- **Privacy:** these are public transparent addresses that already appear in `address_activity`.

### `post_quantum_transactions` (replicated `post_quantum_tx_flows`)

`txid, height, timestamp, tx_index, flow, with_shielded`

- **Meaning:** one row per transaction that creates or spends a Bonsai coin, coinbase included. `flow` comes from `bonsaiFlowOf` (into/out/within). The set equals `transactions.has_bonsai`. Copying this table avoids re-publishing `transactions`.

### `value_pools_daily.fdldf` (`value-pools-v4.sql`, store only)

- **Meaning:** the node-reported ZIP 1018 FDLDF lockbox balance, from `pool_balances_zat->>'fdldf'`, which is already replicated. No source or subscription change.
- **Coverage:** NULL where the node did not report it. The key appears from 3,675,282, with a null value before NU8. `chain_supply` already includes it.

## Evidence (read-only, mainnet, 2026-12-17)

- **Rows:**
  - 2 exposure snapshots (2026-12-16, 2026-12-17).
  - 678 summarised blocks (3,684,900 → 3,685,577; tip 3,685,581).
  - 64 amount rows, 8 legacy sources and 55 Bonsai transaction rows.
- **Consistency:**
  - `fromLegacy` totals 22,333,509 zat, equal to the legacy sources' sum; 12,145,509 zat of it came from exposed keys.
  - The 55 flow rows equal `transactions.has_bonsai` and `sum(bonsai_txs)`.
  - No summary row points to a non-canonical block, and no legacy amount is NULL.
  - Each exposure snapshot's holder and idle splits sum to `exposed_zat`.
- **View bodies over the mainnet tables under the reader's limits** (`work_mem=1MB`, `temp_file_limit=16MB`): `post_quantum_blocks` 678 rows in 2.3 ms; the others under 0.2 ms; no temp files.
- **Load:** a one-time copy of under 1,000 narrow rows, then a few rows per block and one upsert per hour.

## Rollout (owner approval at each host step)

0. **Check the alerts:** healthy, with no `recovery_relations_drift` or `reader_view_drift`.
1. **Merge this PR.** The datasets stay unpublished.
2. **Store migration:** `psql -d ask_analytics -f post-quantum-v1.sql`. It contains no reader grant.
3. **Mainnet source migration:** `post-quantum-source-v1.sql`.
4. **Copy:** `REFRESH PUBLICATION WITH (copy_data=true)`. All five new tables must reach `r` with errors unchanged.
5. **Recovery repin:** add the five tables through `feed-recovery.md`, for 24 relations. `recovery_relations_drift` fires until then; that is expected.
6. **Copy check:** store row counts equal mainnet for all five tables.
7. **Worker build at the merge commit** plus the admission script, then restart.
   - Confirm a live `sql_query` on `blocks` succeeds.
   - **Only then** apply `post-quantum-grant-v1.sql`, and confirm there is no `reader_view_drift`.
8. **Verify as the reader with its limits.** Set them before the role: `SET LOCAL temp_file_limit='16MB'; SET LOCAL work_mem='1MB'; SET LOCAL ROLE ask_public_reader;`. Then check:
   - each view equals the same query on mainnet, row for row, through the store's admitted height;
   - `sum(from_legacy)` and `sum(from_exposed)` match `/v1/quantum/daily` `exposedMoves`.
   - 2026-12-17 result: through height 3,685,610, all four views equal mainnet row for row (same counts and MD5): 2 / 710 / 8 / 55 rows, each in at most 15 ms under the reader limits. `sum(from_legacy)` 22,333,509 and `sum(from_exposed)` 12,145,509 equal `exposedMoves`.
9. **`value-pools-v4.sql`** on the store. Check as the reader that `fdldf` at the latest date equals `/v1/network/stats` `supply.fdldfZat` at that height.
   - 2026-12-17 result: applied; the reader grant is kept. The latest completed date (2026-12-16) precedes NU8, so `fdldf` is NULL there; the first non-NULL row is 2026-12-17, once that date completes.
10. **Live `sql_query`** still rejects the four datasets.
11. **Publish PR:**
    - flip `published`;
    - add `fdldf` to the `value_pools_daily` columns and description;
    - add the four datasets to `analytics-availability.py`, `query-load.py` and the open-data catalogue as applicable.

    Deploy the publish worker build before merging, then merge and deploy `analytics-availability.py`.
