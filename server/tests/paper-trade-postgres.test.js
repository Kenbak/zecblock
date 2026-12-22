'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { runPaper } = require('../signals/paper-trade');
const { RULE, shiftDate } = require('../signals/engine-v3');
const { performance } = require('../signals/paper-ledger');
const { fillSignalPrices } = require('../lib/signal-prices');

const migration = fs.readFileSync(path.join(__dirname, '../deploy/migrations/066_signals_v3_paper.sql'), 'utf8');
const connection = process.env.TEST_ACTIVITY_DATABASE_URL;
const start = '2026-12-31';

function postgresTest(name, fn) {
  test(name, { skip: !connection }, async () => {
    const admin = new Pool({ connectionString: connection });
    const name = `paper_fixture_${process.pid}_${Date.now()}`;
    const url = new URL(connection);
    url.pathname = '/' + name;
    let db;
    try {
      await admin.query(`CREATE DATABASE ${name} TEMPLATE template0`);
      db = new Pool({ connectionString: url.toString(), options: '-c timezone=Pacific/Honolulu' });
      await db.query(migration);
      await db.query(migration);
      await db.query(`
        CREATE TABLE zec_price_daily (date date PRIMARY KEY, price_usd numeric(12,4));
        INSERT INTO zec_price_daily SELECT date '2026-12-31' - n, 100 FROM generate_series(2,200) n;
        INSERT INTO zec_price_daily VALUES ('2026-12-30', 110), ('2026-12-31', 90), ('2027-01-01', 120);
        CREATE TABLE trading_signals (signal_date date, price_usd numeric);
        CREATE TABLE trading_signals_v3 (date date, price_usd numeric);
        INSERT INTO trading_signals_v3 VALUES ('2026-12-30', NULL);
        CREATE TABLE paper_trades AS SELECT 1 AS sentinel;
        CREATE TABLE paper_portfolio AS SELECT 2 AS sentinel;`);
      const sent = [];
      let calls = 0;
      const run = (offset, time = '00:45', price = 100, extra = {}) => {
        const ms = Date.parse(`${shiftDate(start, offset)}T${time}:00Z`);
        return runPaper(db, {
          now: () => ms, env: {}, reportFrom: 0,
          fetchImpl: async url => {
            calls++;
            assert.match(url, /include_last_updated_at=true/);
            return { ok: true, json: async () => ({ zcash: { usd: price, last_updated_at: ms / 1000 - 20 } }) };
          },
          send: async (text, options) => {
            assert.deepEqual(options, { parseMode: null });
            sent.push(text);
          },
          ...extra,
        });
      };
      const activate = () => run(0, '00:01', 100, { activate: true });
      const count = async table => (await db.query(`SELECT count(*)::int AS n FROM paper_v3.${table}`)).rows[0].n;
      await fn({ db, run, activate, sent, count, calls: () => calls });
    } finally {
      if (db) await db.end();
      try { await admin.query(`DROP DATABASE IF EXISTS ${name}`); } finally { await admin.end(); }
    }
  });
}

postgresTest('activation, late decisions, three accounts, round-trip costs, duplicates and untouched legacy data',
  async ({ db, run, activate, sent, count, calls }) => {
    assert.match(await run(0), /No active/);
    assert.equal(calls(), 0);
    assert.match(await activate(), /Activated/);
    assert.match(await activate(), /already exists/);
    assert.equal(await count('paper_runs'), 1);
    await assert.rejects(db.query(`INSERT INTO paper_v3.paper_runs(activated_at,start_date) VALUES (now(),current_date)`), /duplicate/);
    assert.match(await run(0, '00:44'), /No decision/);
    assert.equal(await run(0, '17:45'), 'SETTLED');
    assert.match(await run(0, '18:45', 999), /No decision/);
    assert.equal(await run(1, '23:45', 80), 'SETTLED');
    assert.equal(await run(2, '00:45', 100), 'SETTLED');
    assert.equal(calls(), 3);
    assert.equal(sent.length, 3);
    assert.match(sent[0], /^ZEC · 31 Dec 2026 · Simulated trading, no real money/);
    assert.match(sent[0], /30 Dec 2026 00:00 UTC.*above.*buy ZEC/);
    assert.match(sent[0], /Just holding ZEC: \$9,975.00 \(-0.25%\)/);
    assert.equal(await count('paper_decisions'), 9);
    assert.equal(await count('paper_equity'), 9);
    assert.equal(await count('paper_quotes'), 3);
    assert.equal(await count('paper_fills'), 7);
    const { rows } = await db.query(`
      SELECT d.target, d.signal_date::text, d.price_convention, e.equity_usd::float8 AS value,
        f.side, f.fee_usd::float8 AS fee, f.slippage_usd::float8 AS slip, e.quantity_zec::float8 AS units
      FROM paper_v3.paper_decisions d JOIN paper_v3.paper_equity e USING (run_id,account_id,decision_date)
      JOIN paper_v3.paper_fills f USING (run_id,account_id,decision_date)
      WHERE d.account_id=$1 ORDER BY d.decision_date`, [RULE]);
    // $10,000 - $25 buys 99.75 ZEC. At $80 that sells for $7,980 before $19.95 in costs.
    assert.deepEqual(rows.map(Object.values), [
      ['LONG', '2026-12-30', 'utc_00_open', 9975, 'BUY', 15, 10, 99.75],
      ['CASH', '2026-12-31', 'utc_00_open', 7960.05, 'SELL', 11.97, 7.98, 0],
      ['LONG', '2027-01-01', 'utc_00_open', 7940.149875, 'BUY', 11.940075, 7.96005, 79.40149875],
    ]);
    const metrics = await performance(db, 1, '2027-01-02');
    assert.equal(metrics.buy_and_hold.drawdown, 20.2);
    assert.equal(metrics.buy_and_hold.fills, 1);
    assert.equal(metrics[RULE].fills, 3);
    assert.equal(metrics[RULE].drawdown, 20.59850125);
    await fillSignalPrices(db);
    for (const [table, expected] of [['paper_trades', 1], ['paper_portfolio', 2], ['trading_signals_v3', null]]) {
      const col = table === 'trading_signals_v3' ? 'price_usd' : 'sentinel';
      assert.deepEqual((await db.query(`SELECT ${col} FROM ${table}`)).rows, [{ [col]: expected }]);
    }
    await assert.rejects(db.query('UPDATE paper_v3.paper_equity SET cash_usd = 1'), /append-only/);
    await assert.rejects(db.query('DELETE FROM paper_v3.paper_notifications'), /append-only/);
    await assert.rejects(db.query('TRUNCATE paper_v3.paper_attempts'), /append-only/);
    assert.equal((await db.query("SELECT has_schema_privilege('public','paper_v3','USAGE') AS allowed")).rows[0].allowed, false);
  });

postgresTest('two real connections cannot both settle or send', async ({ activate, run, sent, count }) => {
  await activate();
  const result = await run(0, '00:45', 100, {
    fetchImpl: async () => {
      assert.match(await run(0), /Another worker/);
      return { ok: true, json: async () => ({ zcash: { usd: 100, last_updated_at: Date.parse(start) / 1000 + 2700 } }) };
    },
  });
  assert.equal(result, 'SETTLED');
  assert.equal(await count('paper_decisions'), 3);
  assert.equal(await count('paper_quotes'), 1);
  assert.equal(sent.length, 1);
});

postgresTest('failure on account two rolls back all accounts and retains the original inputs for retries',
  async ({ db, activate, run, calls, count, sent }) => {
    await activate();
    await db.query("ALTER TABLE paper_v3.paper_equity ADD CONSTRAINT fail_second CHECK (account_id <> 'buy_and_hold')");
    await assert.rejects(run(0), /fail_second/);
    for (const table of ['paper_decisions', 'paper_fills', 'paper_equity', 'paper_notifications']) {
      assert.equal(await count(table), 0);
    }
    assert.equal(await count('paper_quotes'), 1);
    await db.query(`ALTER TABLE paper_v3.paper_equity DROP CONSTRAINT fail_second;
      UPDATE zec_price_daily SET price_usd=1 WHERE date='2026-12-30'`);
    assert.equal(await run(0, '02:45', 999), 'SETTLED');
    assert.equal(calls(), 1);
    assert.match(sent[0], /buy ZEC.*\nMarked at \$100.00 \(00:45 UTC\)/);
    const { rows: [q] } = await db.query('SELECT * FROM paper_v3.paper_quotes');
    assert.equal(q.source, 'coingecko');
    assert.equal(q.received_at - q.source_updated_at, 20000);
    assert.ok(q.committed_at instanceof Date);
  });

postgresTest('missing history and bad quotes retry quietly, alert once, expire and carry positions across downtime',
  async ({ db, activate, run, calls, count, sent }) => {
    await activate();
    await run(0);
    await db.query("DELETE FROM zec_price_daily WHERE date='2026-12-31'");
    assert.equal(await run(1, '07:59'), 'INCOMPLETE');
    assert.equal(calls(), 1);
    assert.equal(sent.length, 1);
    assert.equal(await run(1, '08:00'), 'INCOMPLETE');
    assert.equal(sent.length, 2);
    await db.query("INSERT INTO zec_price_daily VALUES ('2026-12-31',90)");
    const invalid = { fetchImpl: async () => ({ ok: true, json: async () => ({ zcash: { usd: 42 } }) }) };
    assert.equal(await run(1, '10:45', 10, invalid), 'INCOMPLETE');
    assert.equal(await run(1, '23:45', 10, invalid), 'MISSED_EXPIRED');
    assert.match(await run(1, '23:45'), /No decision/);
    assert.equal(sent.length, 2);
    assert.equal(await count('paper_quotes'), 1);
    await db.query("INSERT INTO zec_price_daily VALUES ('2027-01-02',150)");
    assert.equal(await run(3, '00:45', 200), 'SETTLED');
    assert.equal(await count('paper_fills'), 3);
    assert.equal(await count('paper_decisions'), 6);
    assert.equal(await count('paper_equity'), 6);
    assert.match(sent.at(-1), /Rule account: \$19,950.00/);
    assert.match(sent.at(-1), /Coverage: 2\/4 days.\nExpired days: 2/);
  });

postgresTest('failed report is delivered once on a later day without repeating settlement',
  async ({ run, activate, calls, sent, count }) => {
    await activate();
    await assert.rejects(run(0, '23:45', 100, { send: async () => { throw Error('offline'); } }), /offline/);
    assert.equal(await count('paper_decisions'), 3);
    assert.equal(await count('paper_notifications'), 1);
    await run(1, '00:01');
    await run(1, '00:02');
    assert.equal(calls(), 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /31 Dec 2026/);
    assert.equal(await count('paper_notifications'), 2);
  });

postgresTest('a night decision settles at once and its report waits until 07:00 UTC', async ({ run, activate, sent, count, calls }) => {
  await activate();
  assert.equal(await run(0, '00:45', 100, { reportFrom: 7 * 3600000 }), 'SETTLED');
  assert.equal(await count('paper_equity'), 3);
  assert.equal(sent.length, 0);
  await run(0, '06:45', 100, { reportFrom: 7 * 3600000 });
  assert.equal(sent.length, 0);
  await run(0, '07:45', 100, { reportFrom: 7 * 3600000 });
  await run(0, '08:45', 100, { reportFrom: 7 * 3600000 });
  assert.equal(sent.length, 1);
  assert.equal(calls(), 1);
});

postgresTest('late activation, missed reviews, final verdict and shutdown after 365 calendar days',
  async ({ run, sent, count, calls }) => {
    assert.match(await run(0, '23:50', 100, { activate: true }), /2027-01-01/);
    assert.match(await run(0, '23:55'), /No decision/);
    assert.equal(await run(1, '23:46'), 'MISSED_EXPIRED');
    assert.equal(await run(366), 'Run complete.');
    assert.equal(await run(367), 'Run complete.');
    assert.equal(await count('paper_attempts'), 365);
    assert.equal(await count('paper_fills'), 0);
    assert.equal(calls(), 0);
    assert.equal(sent.length, 3);
    assert.match(sent[2], /Expired days: 365.*\nDay 365 review.*\nFinal verdict: INCONCLUSIVE/s);
  });

postgresTest('a successful day 365 uses the full fill history and does not reopen on day 366',
  async ({ db, run, activate, sent, calls }) => {
    await activate();
    await db.query(`INSERT INTO zec_price_daily VALUES ('2027-01-02',90), ('2027-01-03',110), ('2027-01-04',90);
      INSERT INTO zec_price_daily SELECT date '2026-12-31' + n, 100 FROM generate_series(164,363) n`);
    for (let n = 0; n < 6; n++) assert.equal(await run(n, '00:45', n % 2 ? 130 : 100), 'SETTLED');
    assert.equal(await run(364), 'SETTLED');
    assert.match(sent.at(-1), /Coverage: 7\/365 days.*Day 365 review: 6 rule trades.*Final verdict: KEEP/s);
    assert.equal(await run(365), 'Run complete.');
    assert.equal(calls(), 7);
  });

postgresTest('raw quote arriving after UTC midnight cannot be used for yesterday', async ({ activate, run, count }) => {
  await activate();
  const after = Date.parse('2027-01-01T00:00:00Z');
  let ms = after - 15 * 60000;
  assert.equal(await run(0, '23:45', 100, {
    now: () => ms,
    fetchImpl: async () => {
      ms = after;
      return { ok: true, json: async () => ({ zcash: { usd: 100, last_updated_at: after / 1000 } }) };
    },
  }), 'MISSED_EXPIRED');
  assert.equal(await count('paper_quotes'), 0);
  assert.equal(await count('paper_decisions'), 0);
});
