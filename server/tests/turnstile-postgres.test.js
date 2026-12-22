'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Pool } = require('pg');

const JOB = path.join(__dirname, '../jobs/refresh-turnstile.js');
const DAY = 86_400_000;
const seconds = iso => Math.floor(Date.parse(iso) / 1000);

const SCHEMA = `
  CREATE TABLE shielded_flows(txid text, pool text, flow_type text, block_time bigint);
  CREATE TABLE transaction_inputs(txid text, prev_txid text, prev_vout int);
  CREATE TABLE transaction_outputs(txid text, vout_index int, value bigint, address text, script_type text);
  CREATE TABLE address_labels(address text PRIMARY KEY, category text);
  CREATE TABLE indexer_state(key text PRIMARY KEY, value text, updated_at timestamptz);
  CREATE TABLE turnstile_daily(date date, pool text, deshielded_zat bigint, held_zat bigint, reshielded_zat bigint,
    exchange_zat bigint, bridge_zat bigint, transferred_zat bigint, tx_count bigint, PRIMARY KEY (date, pool));`;

// Production's database and host both run in Europe/Berlin.
async function withBerlinDatabase(fn) {
  const connection = process.env.TEST_ACTIVITY_DATABASE_URL;
  const admin = new Pool(connection ? { connectionString: connection } : { host: '/tmp', database: 'postgres' });
  const name = `turnstile_${process.pid}_${Date.now()}`;
  let db;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.query(`ALTER DATABASE ${name} SET timezone TO 'Europe/Berlin'`);
    const url = connection ? new URL(connection) : null;
    if (url) url.pathname = `/${name}`;
    db = new Pool({ ...(url ? { connectionString: url.toString() } : { host: '/tmp', database: name }), max: 1 });
    await db.query(SCHEMA);
    const env = {
      ...process.env, TZ: 'Europe/Berlin', DB_NAME: name, DB_HOST: url ? url.hostname : '/tmp',
      DB_PORT: url?.port || '5432', DB_USER: url ? url.username : (process.env.PGUSER || process.env.USER), DB_PASSWORD: url ? url.password : '',
    };
    const run = (...args) => execFileSync(process.execPath, [JOB, ...args], { env, encoding: 'utf8' });
    await fn(db, run);
  } finally {
    if (db) await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`).catch(() => {});
    await admin.end();
  }
}

const deshield = async (db, txid, iso, value) => {
  await db.query("INSERT INTO shielded_flows VALUES ($1,'orchard','deshield',$2)", [txid, seconds(iso)]);
  await db.query("INSERT INTO transaction_outputs VALUES ($1,0,$2,'t1holder','pubkeyhash')", [txid, value]);
};
const rows = async db => (await db.query(`SELECT date::text AS date, SUM(deshielded_zat)::int AS zat, SUM(held_zat)::int AS held
  FROM turnstile_daily GROUP BY date ORDER BY date`)).rows;

test('turnstile days are complete UTC days on a Berlin-time database', async () => {
  await withBerlinDatabase(async (db, run) => {
    const day = offset => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
    const [today, yesterday] = [day(0), day(-1)];
    await deshield(db, 'a', `${yesterday}T00:30:00Z`, 1);
    await deshield(db, 'b', `${yesterday}T22:30:00Z`, 10); // after Berlin midnight in summer
    await deshield(db, 'c', `${yesterday}T23:30:00Z`, 100); // after Berlin midnight all year
    await deshield(db, 'd', `${today}T00:00:00Z`, 1000);
    run();
    assert.deepEqual(await rows(db), [
      { date: yesterday, zat: 111, held: 111 },
      { date: today, zat: 1000, held: 1000 },
    ], 'both days are written, today included, and no hour is lost');
  });
});

test('--rebuild recomputes history month by month, drops stale days and keeps the bookmark', async () => {
  await withBerlinDatabase(async (db, run) => {
    await deshield(db, 'sprout-era', '2016-11-01T12:00:00Z', 3); // before the history this table keeps
    await deshield(db, 'old', '2026-01-31T23:30:00Z', 5);
    await deshield(db, 'new', '2026-02-01T12:00:00Z', 7);
    await db.query("INSERT INTO transaction_inputs VALUES ('spend','new',0)");
    await db.query("INSERT INTO indexer_state VALUES ('turnstile_last_processed_time','123',NOW())");
    await db.query(`INSERT INTO turnstile_daily VALUES ('2026-01-30','orchard',9,9,0,0,0,0,1), ('2026-02-01','orchard',12,12,0,0,0,0,2)`);

    run('--rebuild', '--from=2026-02-01');
    assert.deepEqual(await rows(db), [{ date: '2026-01-30', zat: 9, held: 9 }, { date: '2026-02-01', zat: 7, held: 0 }]);

    run('--rebuild');
    assert.deepEqual(await rows(db), [{ date: '2026-01-31', zat: 5, held: 5 }, { date: '2026-02-01', zat: 7, held: 0 }]);
    assert.equal((await db.query('SELECT value FROM indexer_state')).rows[0].value, '123');
    assert.throws(() => run('--rebuild', '--from=2026-02-31'));
  });
});

test('--sweep moves outputs spent since then out of held', async () => {
  await withBerlinDatabase(async (db, run) => {
    const day = new Date(Date.now() - 40 * DAY).toISOString().slice(0, 10);
    await deshield(db, 'x', `${day}T12:00:00Z`, 7);
    await db.query("INSERT INTO transaction_inputs VALUES ('spend','x',0)");
    await db.query("INSERT INTO turnstile_daily VALUES ($1,'orchard',7,7,0,0,0,0,1), ('2020-01-01','orchard',9,9,0,0,0,0,1)", [day]);
    run('--sweep');
    assert.deepEqual(await rows(db), [{ date: '2020-01-01', zat: 9, held: 9 }, { date: day, zat: 7, held: 0 }]);
  });
});
