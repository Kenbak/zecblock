# Public API database role

The public API should not be able to change chain data or labels. If the API
process were ever compromised, its database login must not let anyone rewrite
`blocks`, `transactions`, `address_labels` or any other table that the indexer,
jobs or operator scripts own.

`zecblock_api` can:

- read every table, view and materialized view in `public`, including tables
  created later by `zcash_user` or `postgres` (default privileges);
- write only what the API itself writes:

| Table | Privileges | Writer |
| --- | --- | --- |
| `tip_reports` | INSERT (+ `tip_reports_id_seq` USAGE) | `server/api/fork-monitor.js` |
| `fork_monitor_nodes` | INSERT, UPDATE, DELETE | `server/api/routes/crosslink/fork-monitor.js`, `_helpers.js` |
| `mempool_expiries` (mainnet, migration 069) | INSERT | `server/api/lib/mempool-expiry.js` |

The indexer, cron jobs, the bot and operator scripts keep their own login from
`server/api/.env` or their units. Only the API unit gets `zecblock_api`.

`server/tests/api-db-writes.test.js` walks the API's require graph and fails
when the API gains a write to a table that is not in this list. When that
happens, grant the new table here in `role.sql`, re-run `apply.sh` on every
database before deploying, and update the test.

## Apply (as root on the database host)

```bash
./apply.sh <database>          # creates/updates the role; password in /etc/zecblock/api-db.env (0600)
./check.sh <database>          # logs in as the role; every statement rolled back; all lines must say PASS
install -m 0644 60-db-role.conf /etc/systemd/system/<api unit>.service.d/60-db-role.conf
systemctl daemon-reload && systemctl restart <api unit>
```

Then confirm `pg_stat_activity` shows `cipherscan-api` as `zecblock_api`,
`/health/deep` is healthy, compare `route-sweep.js` status codes before and
after, and check the PostgreSQL log and API journal for `permission denied`.

A read replica (`REPLICA_DATABASE_URL`) carries its own login; switch it to
`zecblock_api` separately (the role replicates from the primary).

Rollback: remove the drop-in and restart the API unit. The role can stay.
