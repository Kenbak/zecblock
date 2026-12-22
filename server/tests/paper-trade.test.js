'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { RULE, utcDate, shiftDate, signal, targets, verdict } = require('../signals/engine-v3');
const { validateQuote } = require('../lib/paper-quote');
const { report } = require('../signals/paper-report');

const date = '2028-03-01';
const history = () => Array.from({ length: 200 }, (_, i) => ({
  date: shiftDate(date, i - 200), price_usd: '0.1000',
}));

test('UTC midnight including leap day, equal SMA and independent nested windows', () => {
  assert.equal(utcDate(Date.parse('2028-02-29T15:59:59.999-08:00')), '2028-02-29');
  assert.equal(utcDate(Date.parse('2028-02-29T16:00:00-08:00')), date);
  const rows = history();
  assert.equal(rows.at(-1).date, '2028-02-29');
  assert.deepEqual(targets(signal(rows, date)), { [RULE]: 'CASH', buy_and_hold: 'LONG', sma200: 'CASH' });
  rows[149].price_usd = '200';
  rows[199].price_usd = '1';
  const snapshot = signal(rows, date);
  assert.deepEqual(snapshot, { signal_price_usd: 1, sma50: 0.118, sma200: 1.104 });
  assert.deepEqual(targets(snapshot), { [RULE]: 'LONG', buy_and_hold: 'LONG', sma200: 'CASH' });
});

test('reject short, missing, duplicated, misdated or invalid history anywhere in 200 days', () => {
  const rows = history();
  for (const sample of [[], rows.slice(150), rows.slice(1), [...rows, rows[199]],
    rows.with(12, rows[11]), rows.with(199, { date, price_usd: 10 })]) {
    assert.equal(signal(sample, date), null);
  }
  for (const price_usd of [null, 0, -1, NaN, Infinity, 'NaN', '']) {
    assert.equal(signal(rows.with(4, { ...rows[4], price_usd }), date), null);
  }
});

test('raw CoinGecko time must be present and within the previous ten minutes including endpoints', () => {
  const now = Date.parse(date);
  const quote = (last_updated_at, usd = 12) => validateQuote({ zcash: { usd, last_updated_at } }, now);
  for (const time of [undefined, null, now / 1000 + 1, now / 1000 - 660, now / 1000 - 601, NaN]) {
    assert.throws(() => quote(time));
  }
  for (const price of [0, -2, Infinity, NaN, null]) assert.throws(() => quote(now / 1000, price));
  assert.equal(quote(now / 1000).updated.getTime(), now);
  assert.equal(quote(now / 1000 - 600).updated.getTime(), now - 600000);
});

test('verdict tests fill count first, then strict outperformance or both inclusive risk thresholds', () => {
  const hold = { net: 30, drawdown: 45 };
  const result = (fills, net, drawdown) => verdict({ fills, net, drawdown }, hold);
  assert.equal(result(5, 50, 0), 'INCONCLUSIVE');
  assert.equal(result(6, 30.01, 55), 'KEEP');
  assert.equal(result(6, 30, 45), 'RETIRE');
  assert.equal(result(6, 20, 30), 'KEEP');
  assert.equal(verdict({ fills: 6, net: -0.2, drawdown: 12.1 }, { net: 9.8, drawdown: 27.1 }), 'KEEP');
  assert.equal(result(6, 19.99, 30), 'RETIRE');
  assert.equal(result(6, 20, 30.01), 'RETIRE');
});

test('reports include only scheduled reviews, expired coverage and day 365 verdict', () => {
  const a = { fills: 3, net: 0, drawdown: 0, equity: 10000 };
  const text = day => report({ date, day, accounts: { [RULE]: a, buy_and_hold: a, sma200: a }, missed: 1 });
  const first = report({ date, day: 1, accounts: { [RULE]: a, buy_and_hold: a, sma200: a }, missed: 0,
    snapshot: { signal_price_usd: 100.0001, sma50: 100.000002 },
    quote: { price_usd: 100, received_at: new Date(date) } });
  assert.match(first, /Price \$100\.0001 .*above the average \$100\.000002/);
  assert.doesNotMatch(text(89), /review/);
  for (const day of [90, 180, 365]) {
    assert.match(text(day), new RegExp(`Day ${day} review`));
    assert.match(text(day), /Expired days: 1/);
  }
  assert.match(text(365), /Final verdict: INCONCLUSIVE/);
});

test('hourly oneshot replaces the cron entry and leaves upstream processing with prices', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  assert.doesNotMatch(read('deploy/crontab.production'), /daily-v3|paper-trade/);
  const service = read('deploy/cipherscan-signals-v3.service');
  assert.match(service, /Type=oneshot/);
  assert.match(service, /WorkingDirectory=\/root\/cipherscan\n/);
  assert.match(service, /ExecStart=\/root\/cipherscan\/server\/signals\/daily-v3.sh/);
  const timer = read('deploy/cipherscan-signals-v3.timer');
  assert.match(timer, /OnCalendar=\*-\*-\* \*:45:00 UTC/);
  assert.match(timer, /Persistent=true/);
  const script = read('signals/daily-v3.sh');
  assert.match(script, /paper-trade.js/);
  assert.doesNotMatch(script, /engine-v3|pool-realized-cap|compute-mvrv/);
  assert.match(read('deploy/cipherscan-prices.service'), /refresh-pool-realized-cap.*\n.*compute-mvrv/);
});
