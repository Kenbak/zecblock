# Pool balances per block and address balances

Adds to the analytics store, through the existing `ask_public_core_v1` feed, two
columns on `transactions`: `value_balance_sapling` and `value_balance_sprout`.
With the columns already there they give every pool's change in every block.

Three views for the open data export only. Zift and MCP do not list them:

- `block_pool_changes_query`: change of each pool per canonical block, next to
  the node's own balances where recorded.
- `address_changes_query`: signed address changes, up to the last replicated block.
- `post_quantum_address_changes_query`: the same for `tu1` addresses, which
  `public.addresses` leaves out.

The exporter turns them into `pool_balances` and `address_balances`.

## Rollback (written first; reverse order)

1. Restore the previous exporter, then
   `REVOKE ALL ON analytics_public.block_pool_changes_query,analytics_public.address_changes_query,analytics_public.post_quantum_address_changes_query FROM ask_public_reader;`
2. Mainnet: `pool-balances-source-v1-rollback.sql`, then note `SELECT pg_current_wal_lsn();`.
3. Store, once apply has passed that LSN:
   `DROP TABLE IF EXISTS analytics_meta.pool_values_backfill;` then
   `PGOPTIONS='-c zecblock.pools_source_rollback_lsn=<lsn>' psql -X -d ask_analytics -f pool-balances-v1-rollback.sql`.

`transaction-details-v1-rollback.sql` and `transparent-v1-rollback.sql` come after
this one. If the subscription disables itself, run step 2, enable it, then follow
`feed-recovery.md`.

## Rollout (owner approval at each host step)

0. **Check:** alerts healthy, no export running. Disable the open data timer until step 7.
1. **Store:** `pool-balances-v1.sql`, then `pool-balances-index-v1.sql`.
2. **Mainnet:** `pool-balances-source-v1.sql`. Do not run `REFRESH PUBLICATION`.
   Confirm `public.transactions` is still `r` and errors are unchanged.
3. **Stage the backfill** on the store:
   `CREATE UNLOGGED TABLE analytics_meta.pool_values_backfill(txid text PRIMARY KEY,block_height bigint NOT NULL,value_balance_sapling bigint,value_balance_sprout bigint);`
   Once the standby has replayed step 2, stream from it into `\copy`:
   `COPY (SELECT txid,block_height,value_balance_sapling,value_balance_sprout FROM public.transactions WHERE has_sapling OR has_sprout) TO STDOUT`.
   Then index `block_height` and `ANALYZE`.
4. **Backfill** with `pool-balances-backfill-v1.sql`, 20,000 heights at a time.
   Time the first range before looping and stop at the first error. Then drop the
   staging table and `VACUUM (ANALYZE) public.transactions`.
5. **Worker and admission build**, then restart. Confirm a live `sql_query`,
   **only then** apply `pool-balances-grant-v1.sql` and run a `sql_query` again.
6. **Export:** install the exporter and run it without publishing. The first run
   reads the whole chain for `pool_balances`; later runs read the last file only.
7. Publish, enable the timer, then merge: the dataset page goes last.

## Evidence (read-only, mainnet, 2026-12-29)

- Balances added up from genesis equal the node's for all five pools at all
  227,464 blocks recorded between 3,498,854 and 3,729,002.
- On all 3,714 days of supply history, total supply minus the five pools equals
  the lockbox, plus `fdldf` from NU8.
- The computed lockbox at height 3,543,404 equals the node's: 7,443,843,750,000.
- At height 3,725,966, 865,167 addresses hold 1,211,622,633,786,915 zatoshis and
  scripts without an address 78,848,930,143. Together they equal the transparent
  pool, 1,211,701,482,717,058.
- 2,755,265 of 19,378,155 transactions need the backfill.
- 5,000 blocks of pool changes read in 1.4 to 11.6 s under the reader's limits.

`test/v1/ask-logical-sync.test.js` (PG16, CI) runs the migration, backfill, grant
and rollback between two real clusters.
