# Open data export

Publishes canonical Zcash mainnet tables as Parquet to the
[`zecblock/zcash-mainnet`](https://huggingface.co/datasets/zecblock/zcash-mainnet)
dataset on Hugging Face.

`catalogue.py` lists every published table, with its columns, units and
definition version. Bump a table's `version` when its meaning changes.

## How a snapshot is built

1. Read from the reviewed `analytics_public` views as `ask_public_reader`, and
   transparent inputs and outputs from the `open_data` views on the standby as
   `open_data_reader`. The standby must hold the snapshot's own block hash.
2. Select the last completed UTC date whose blocks are all at least 100 blocks deep.
3. Hold observation tables (`block_timing`, `reorgs`, `orphaned_blocks`) 30 days
   behind that date.
4. Reconcile every partition: row counts against the view, one row per height for
   `blocks` and `issuance`, `transactions` against block totals minus coinbase, and transparent inputs and
   outputs against the counts recorded for each transaction.
5. Stage the bundle, verify every file, then swap it in. A failed run keeps the
   previous bundle and publishes nothing.

Finished height buckets are reused between runs. A bucket is rebuilt if its row
count changes or its table's definition version is bumped. `export --full`
rebuilds everything.

Export has database access and no network. Publish has network access and a
token, and no database. Publish refuses a bundle that fails its checksums, has
stray files or would move the dataset backwards, and it never creates the
repository.

## Install on the analytics host

Run as root, from a checkout of the release commit:

```bash
NEEDRESTART_MODE=l apt-get install -y python3.12-venv
install -d -o ask_query -g ask_db_socket -m 0755 /srv/open-data
install -d -m 0755 /opt/zecblock-open-data/server
cp -R server/open-data /opt/zecblock-open-data/server/
python3 -m venv /opt/zecblock-open-data/venv
/opt/zecblock-open-data/venv/bin/pip install -r server/open-data/requirements.txt
cp server/deploy/ask-analytics/zecblock-open-data-*.{service,timer} /etc/systemd/system/
systemctl daemon-reload
```

### Transparent inputs and outputs

These tables are too large to replicate, so the exporter reads the standby
through a dedicated SSH tunnel. Set it up once:

1. Apply `chain-source.sql` on the mainnet primary and set the password of
   `open_data_reader` with `\password`.
2. On the standby, create the shell-less account `open_data_tunnel`, allow one
   dedicated key from the analytics host only, and install
   `open-data-tunnel.conf`. Follow `private-transport.md` for the key options and
   for checking `sshd` before a reload.
3. On the analytics host, create the user `open_data_transport` and the group
   `open_data_chain`, put the key and pinned host key in
   `/etc/zecblock-open-data-chain`, set `SOURCE_HOST` in
   `zecblock-open-data-chain.service` and enable it.
4. Store the password in `/etc/zecblock/open-data-chain-pgpass` (libpq format),
   owned by root with mode 0600.

The Ask worker is not in `open_data_chain`, so it cannot reach the socket.

Store a fine-grained Hugging Face token with write access to the
`zecblock/zcash-mainnet` dataset in `/etc/zecblock/open-data-hf-token`, owned by
root with mode 0600. The dataset repository must already exist.

Run the first export by hand, inspect `/srv/open-data/current`, then
enable the daily timer:

```bash
systemctl start zecblock-open-data-export.service
systemctl enable --now zecblock-open-data-export.timer
```

A successful export starts the publish unit.

## Test

```bash
OPEN_DATA_PG_BIN=/usr/lib/postgresql/16/bin python3 -m unittest discover -s server/open-data
```
