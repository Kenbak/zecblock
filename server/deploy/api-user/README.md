# Public API system user

The public API runs as `zecblock-api`, a system user with no shell, no
capabilities and no access to the writer credentials that the indexer, jobs and
bot share in `server/api/.env`. Code execution inside the API therefore gets
only what the API itself holds: its read-mostly `zecblock_api` database login
(see `../api-db-role`) and its own service keys.

## What the API sees

| Resource | How |
| --- | --- |
| Code, `node_modules` | `/root/cipherscan` bound read-only into an otherwise empty `/root` (`TemporaryFileSystem`) |
| `.env` files in the checkout | masked (`InaccessiblePaths`) and root `0600` |
| Settings | `/etc/zecblock/api.env` (`.env` minus the writer login, from `split-env.js`), then `/etc/zecblock/api-db.env`; systemd reads both as root |
| Writable state | `/var/lib/zecblock-api` only (compact-block cache) |
| `/health/deep` subsidy file (testnet) | the health job publishes `health-api.json` (0640, group `zecblock-api`) after each run (`50-`/`51-` drop-ins); `zz-api-user-subsidy-health.conf` points the API at it |
| Attestation and Canary snapshots | only those two DynamicUser state directories are bound into an empty `/var/lib/private`; read through group `nogroup` |
| PostgreSQL, Redis, node RPC/gRPC, Canary | loopback TCP, unchanged |

Everything else is in `70-unprivileged.conf`: no capabilities, no new
privileges, read-only system, private `/tmp` and devices, other processes
invisible, `@system-service` syscalls only.

Jobs and the bot are unchanged: they run as root and keep reading
`server/api/.env` (`server/lib/job-utils.js`). After the split, API settings are
edited in `/etc/zecblock/api.env`; settings that jobs also use stay in `.env`
as well. Re-run `split-env.js` (via `apply.sh`) after changing a shared key.

## Rollout on a host (root)

```bash
cd /root/cipherscan/server/deploy/api-user
./apply.sh <api unit> [--deploy-user]   # users, permissions, api.env, job drop-ins; no restart
./switch.sh <api unit> <port> 60        # installs 70-unprivileged.conf, restarts, check.sh, 60-min guard
```

`switch.sh` rolls back at once when the API is not healthy within 30 s or
`check.sh` fails. `guard.sh` then rolls back on any EACCES/EPERM/seccomp line
in the API journal, 4 consecutive `/health/deep` failures or 3 restarts
(log: `/var/log/zecblock-api-user-guard.log`). Compare
`../api-db-role/route-sweep.js` output from before and after.

Rollback by hand: `rollback.sh <api unit>` (removes the drop-in, restarts).

## Unprivileged deploys

`apply.sh --deploy-user` creates `zecblock-deploy`, gives it the checkout (not
the secrets) and the CI key from root's `authorized_keys` (as `restrict`), and
installs `/usr/local/sbin/zecblock-deploy-priv`, the only command it may run
with sudo. The wrapper restarts or disables only the units named in
`/etc/zecblock/deploy.env`, reads deploy status, and runs the migration check
as `zecblock-api`. Set the target's `sshUser` to `zecblock-deploy` in
`../release/targets.json` once the host is ready.

`host.sh` installs dependencies with `--ignore-scripts` everywhere and rebuilds
only the native packages in `ROOT_INSTALL_SCRIPTS`;
`server/tests/api-user.test.js` fails when a lockfile gains another install
script.
