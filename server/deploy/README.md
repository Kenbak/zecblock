# CipherScan mainnet operations

These files are the version-controlled source for the mainnet API, Zebra,
scheduled jobs, and PostgreSQL backups. Deployment-local secrets remain outside
Git in `server/api/.env`.

The list-response cache uses the host's private Redis instance. Install Redis,
keep it bound to loopback/private interfaces, and enable persistence before
enabling `API_LIST_CACHE_ENABLED=1`. The API fails open to PostgreSQL if Redis
is unavailable, but archive TTFB will regress until Redis recovers.

Set the rollout controls in `server/api/.env`; the systemd unit deliberately
does not override them so changing the flag to `0` and restarting the API is a
quick rollback:

```dotenv
API_LIST_CACHE_ENABLED=1
API_CACHE_NAMESPACE=mainnet
API_LIST_CACHE_MAX_ENTRIES=1000
API_LIST_CACHE_REDIS_TIMEOUT_MS=50
```

## Install services

```bash
sudo cp server/deploy/zebrad-mainnet.service /etc/systemd/system/
sudo cp server/deploy/zcash-api-mainnet.service /etc/systemd/system/
sudo cp server/deploy/Caddyfile.example /etc/caddy/Caddyfile
sudo systemctl daemon-reload
sudo systemctl enable --now redis-server zebrad-mainnet zcash-api-mainnet caddy
```

## Scheduled jobs

During a full database rebuild, install the reduced profile so analytics do not
publish incomplete aggregates:

```bash
sudo mkdir -p /var/log/cipherscan
crontab server/deploy/crontab.backfill
```

After block coverage is complete and validated:

```bash
crontab server/deploy/crontab.production
```

`crontab.production` defines the mainnet primary schedule. Edit the file,
merge it, then install it; do not edit the server's crontab directly.

## V3 paper trading

Only on the active mainnet primary, apply migration 066 as the job owner
and install the revised production crontab first. Confirm the old 21:00
V3 entry is gone, including any copy pointing to an analytics checkout.
Keep `cipherscan-prices.timer` enabled for daily prices, the pool model and
MVRV. The separate `cipherscan-signals-v3.timer` starts the paper worker at
minute 45 of each UTC hour from `/root/cipherscan`. The oneshot service and
PostgreSQL advisory lock 839341 prevent overlapping runs.

```sh
cd /root/cipherscan
sudo cp server/deploy/cipherscan-signals-v3.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now cipherscan-signals-v3.timer
export NODE_PATH=/root/cipherscan/server/api/node_modules
node server/signals/paper-trade.js --activate
```

Check the [run rules](../signals/README.md#v3-forward-test) and Telegram
configuration before activation. To stop scheduling, run
`sudo systemctl disable --now cipherscan-signals-v3.timer` and keep all rows.
Leave the timer disabled on standby.

## Calendar source watcher

`cipherscan-calendar-watch.timer` runs `server/jobs/watch-calendar-sources.js`
every six hours. It reads public forum announcements (governance, Foundation,
protocol, Zebra, ecosystem updates and retroactive-grants organizer posts) and
Zebra/zcashd/Zallet release notes, plus one X recent-search over the ecosystem
accounts in `server/lib/zcash-x-accounts.js` (override with
`CALENDAR_WATCH_X_ACCOUNTS`), extracts upcoming dates and mainnet block
heights, and sends one Telegram digest of candidates not yet in
`/calendar`. It never edits the calendar: approved events are added to
`lib/grant-rounds.ts` or `lib/zcash-calendar.ts` in a normal change.

```bash
node server/jobs/watch-calendar-sources.js --preview   # print candidates; no state, no Telegram
sudo cp server/deploy/cipherscan-calendar-watch.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now cipherscan-calendar-watch.timer
```

X uses `X_BEARER_TOKEN` or `X_ACCESS_TOKEN` if set, otherwise it reads only
the `X_ACCESS_TOKEN` line from the bot's `/root/cipherscan/server/bot/.env`
(`CALENDAR_WATCH_X_TOKEN_FILE`). It never refreshes that token: X refresh
tokens are single-use and the bot owns them. An expired token skips X for that
run. Each run costs one paid X search request.

`node server/scripts/x-pulse.js` uses the same accounts and token rule to brief
what the ecosystem is posting (top posts, trending terms, format of what
performs, our accounts as a baseline) before drafting @zecblock posts.

State (seen sources) lives in `/var/lib/cipherscan-calendar-watch/state.json`;
a document is only marked seen after its digest is delivered.

## Tachyon X watch

`cipherscan-tachyon-watch.timer` runs `server/jobs/watch-tachyon-x.js` every
hour; the job reads X at most every five hours after a success
(`TACHYON_X_WATCH_MIN_HOURS`), so a run lands while the bot's token is fresh. It reads new X posts from the accounts in
`server/lib/tachyon-x-watch.js` (override with `TACHYON_X_ACCOUNTS`), replies
included, plus a keyword search for others naming Tachyon with Zcash
(`TACHYON_X_KEYWORDS`, empty to disable), and writes one Markdown digest per run
with new posts to `/var/lib/cipherscan-tachyon-watch/digests/` (kept 90 days).
The private research wiki pulls those digests. It posts nothing and sends no
Telegram message.

```bash
node server/jobs/watch-tachyon-x.js --preview   # print the last two days; no state, no files
sudo cp server/deploy/cipherscan-tachyon-watch.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now cipherscan-tachyon-watch.timer
```

Same token rule as the calendar watcher: never refreshes the bot's token. A
401 (expired token), 402 or 429 skips the run without moving the window, so
the next successful run catches up as long as it falls within X's seven-day
recent-search limit. Each run makes two or more paid search requests and reads at most
`TACHYON_X_WATCH_MAX_POSTS` posts (default 150). State (`lastSuccess` and seen
post IDs for 14 days) lives in `/var/lib/cipherscan-tachyon-watch/state.json`.

## Node map

The node map resolves peer IP geolocation via the free ip-api.com batch endpoint
(no API key required). Lookups happen server-side during the cron job; no client
IPs are exposed to the frontend.

1. Apply `cipherscan-rust/schema/migrations/010_node_map.sql`.
2. Run `node server/jobs/sync-nodes.js` once and verify the aggregated node
   endpoints before installing the production crontab.

## PostgreSQL backups

The backup script mounts the Hetzner Storage Box over SSHFS and writes a
custom-format dump directly to that mount. It never creates a full dump on the
server's root disk. The temporary remote filename is verified and atomically
renamed before the success marker is updated.

Prerequisites:

1. Add the server's SSH public key to the Storage Box.
2. Verify key-only access on port 23.
3. Install SSHFS (`apt install sshfs` on Ubuntu).
4. Run `server/deploy/backup-postgres.sh` once manually. Before a destructive
   migration, use `FULL_VERIFY=true server/deploy/backup-postgres.sh` so every
   archive member is read and decompressed before the backup is published.
5. Confirm a non-empty `.dump` exists remotely and record a restore drill.

Override `DATABASE`, `STORAGEBOX`, `STORAGEBOX_PORT`, `STORAGEBOX_PATH`,
`MOUNT_DIR`, or `RETENTION_DAYS` through the environment when needed.
`FULL_VERIFY=true` enables a complete archive read; normal scheduled backups
always validate the custom archive header and table of contents.

Restore into a new database:

```bash
scp -P 23 "$STORAGEBOX":backups/<backup>.dump /tmp/
sudo -u postgres createdb zcash_explorer_restore_test
sudo -u postgres pg_restore \
  --exit-on-error \
  --no-owner \
  --dbname zcash_explorer_restore_test \
  /tmp/<backup>.dump
```

Never treat an upload as verified until a restore drill succeeds.

## Zero Indexer attestation monitor

See [ATTESTATIONS.md](./ATTESTATIONS.md) for the isolated public-endpoint observer,
its read-only API contract, and deployment/rollback instructions. This feature
does not operate a shim or hub and requires no database migration.
