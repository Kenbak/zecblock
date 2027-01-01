const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { once } = require('node:events');
const { loadBlockSpeed, DAYS_SQL, SUMMARY_SQL, SPEED_BUCKETS } = require('../api/lib/block-speed');
const { networkSchedule } = require('../api/lib/network-schedule');

function load(file, overrides = {}) {
  const filename = path.resolve(file);
  const module = { exports: {} };
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const localRequire = name => {
    if (name in overrides) return overrides[name];
    if (name === 'next/link') return { __esModule: true, default: ({ children, ...props }) => React.createElement('a', props, children) };
    if (name.startsWith('@/') || name.startsWith('.')) {
      const base = name.startsWith('@/') ? path.resolve(name.slice(2)) : path.resolve(path.dirname(filename), name);
      if (base.endsWith('.json')) return require(base);
      return load(fs.existsSync(`${base}.ts`) ? `${base}.ts` : `${base}.tsx`, overrides);
    }
    return require(name);
  };
  new Function('module', 'exports', 'require', output)(module, module.exports, localRequire);
  return module.exports;
}

const DAY = 86400;
const now = Date.parse('2026-10-22T12:00:00Z');
const nowTs = now / 1000;
const testnetInfo = { chain: 'test', blocks: 4528500, upgrades: { b: { name: 'Blossom', activationheight: 584000 }, n: { name: 'NU7', activationheight: 4465026 } } };
const mainnetInfo = { chain: 'main', blocks: 3526500, upgrades: { b: { name: 'Blossom', activationheight: 653600 } } };

// A linear chain: tip at nowTs, constant spacing within each era.
function chainPool({ tip, nu7 = null, before, after = before, daysRows = [], summaryRow = { intervals: 0 } }) {
  const queries = [];
  const timestampAt = height => nu7 != null && height < nu7
    ? nowTs - (tip - nu7) * after - (nu7 - height) * before
    : nowTs - (tip - height) * after;
  return { queries, pool: { async query(sql, params = []) {
    queries.push({ sql, params });
    if (sql.startsWith('SELECT height, timestamp FROM blocks ORDER BY height DESC LIMIT 1')) return { rows: [{ height: tip, timestamp: nowTs }] };
    if (sql.startsWith('SELECT timestamp FROM blocks WHERE height = $1')) return { rows: params[0] <= tip ? [{ timestamp: timestampAt(params[0]) }] : [] };
    if (sql === DAYS_SQL) return { rows: daysRows };
    if (sql === SUMMARY_SQL) return { rows: [summaryRow] };
    throw new Error(`unexpected SQL ${sql.slice(0, 60)}`);
  } } };
}

test('history range widens by height lookups until it starts before the requested UTC day', async () => {
  const tip = 4528500; const nu7 = 4465026;
  const { pool, queries } = chainPool({ tip, nu7, before: 10, after: 25 });
  const payload = await loadBlockSpeed({ pool, info: testnetInfo, schedule: networkSchedule(testnetInfo), now });
  const days = queries.find(q => q.sql === DAYS_SQL);
  const historyStart = Math.floor(nowTs / DAY) * DAY - 30 * DAY;
  assert.deepEqual(days.params.slice(1), [tip, historyStart, nu7]);
  const lookups = queries.filter(q => q.sql.startsWith('SELECT timestamp FROM blocks WHERE height')).map(q => q.params[0]);
  const historyLookups = lookups.slice(0, lookups.indexOf(nu7));
  assert.ok(historyLookups.length > 1, 'a dense pre-NU7 era requires widening beyond the 25-second estimate');
  assert.equal(days.params[0], historyLookups.at(-1));
  assert.equal(payload.coverage.complete, true);
  assert.ok(payload.coverage.fromTimestamp <= historyStart - 3 * 3600);
  assert.deepEqual(payload.activation, { height: nu7, timestamp: nowTs - (tip - nu7) * 25 });
});

test('seven-day windows respect activation and target spacing', async () => {
  const tip = 4528500; const nu7 = 4465026;
  const summaryRow = { first_height: 4504307, last_height: tip, first_timestamp: nowTs - 7 * DAY, last_timestamp: nowTs, intervals: 24193, elapsed: 604825, median: 18, p90: 54.00000000000003 };
  const { pool, queries } = chainPool({ tip, nu7, before: 10, after: 25, summaryRow });
  const payload = await loadBlockSpeed({ pool, info: testnetInfo, schedule: networkSchedule(testnetInfo), now });
  const [latest, before] = queries.filter(q => q.sql === SUMMARY_SQL);
  assert.deepEqual(latest.params.slice(2), [nowTs - 7 * DAY, Number.MAX_SAFE_INTEGER, nu7, tip + 1, 25], 'latest window starts no earlier than activation');
  assert.deepEqual(before.params.slice(1), [nu7 - 1, payload.activation.timestamp - 7 * DAY, Number.MAX_SAFE_INTEGER, 0, nu7, 75], 'each window buckets against its own target');
  assert.equal(payload.windows.latest.averageSeconds, 25);
  assert.equal(payload.windows.latest.p90Seconds, 54);
  assert.equal(payload.windows.latest.targetSeconds, 25);
  assert.equal(payload.windows.beforeUpgrade.targetSeconds, 75);
});

test('seven-day summaries count intervals in target-relative buckets', async () => {
  assert.deepEqual(SPEED_BUCKETS.map(b => b.upToTarget), [0.25, 1, 2, 4, null]);
  assert.match(SUMMARY_SQL, /COUNT\(\*\) FILTER \(WHERE dt < \$7::double precision \* 0\.25\)::integer AS bucket_0/, 'non-positive header intervals fall in the first bucket');
  assert.match(SUMMARY_SQL, /FILTER \(WHERE dt >= \$7::double precision \* 0\.25 AND dt < \$7::double precision \* 1\)::integer AS bucket_1/);
  assert.match(SUMMARY_SQL, /FILTER \(WHERE dt >= \$7::double precision \* 4\)::integer AS bucket_4/);
  const summaryRow = { first_height: 1, last_height: 8064, first_timestamp: 1, last_timestamp: 2, intervals: 8064, elapsed: 607219, median: 52, p90: 172,
    bucket_0: 1800, bucket_1: 3300, bucket_2: 1900, bucket_3: 920, bucket_4: 144 };
  const { pool, queries } = chainPool({ tip: 3526500, before: 75, summaryRow });
  const payload = await loadBlockSpeed({ pool, info: mainnetInfo, schedule: networkSchedule(mainnetInfo), now });
  assert.equal(queries.find(q => q.sql === SUMMARY_SQL).params[6], 75);
  assert.deepEqual(payload.windows.latest.distribution, [
    { key: 'super-fast', upToTarget: 0.25, upToSeconds: 18.75, blocks: 1800 },
    { key: 'fast', upToTarget: 1, upToSeconds: 75, blocks: 3300 },
    { key: 'slow', upToTarget: 2, upToSeconds: 150, blocks: 1900 },
    { key: 'very-slow', upToTarget: 4, upToSeconds: 300, blocks: 920 },
    { key: 'long-wait', upToTarget: null, upToSeconds: null, blocks: 144 },
  ]);
  const { pool: untargeted } = chainPool({ tip: 3526500, before: 75, summaryRow });
  const unscheduled = await loadBlockSpeed({ pool: untargeted, info: mainnetInfo, schedule: null, now });
  assert.equal(unscheduled.windows.latest.distribution, null, 'no target spacing means no buckets rather than zero counts');
});

test('days split by activation, and the current day, are not complete', async () => {
  const start = Math.floor(nowTs / DAY) * DAY;
  const row = (dayStart, nu7, first, last, elapsed) => ({ day_start: String(dayStart), nu7, first_height: first, last_height: last, intervals: last - first + 1, elapsed: String(elapsed), median: 52, p90: 172 });
  const daysRows = [
    row(start - 2 * DAY, false, 100, 1251, 86400),
    row(start - DAY, false, 1252, 1700, 34000), row(start - DAY, true, 1701, 3700, 52400),
    row(start, true, 3701, 4000, 7500),
  ];
  const info = { chain: 'test', blocks: 4000, upgrades: { b: { name: 'Blossom', activationheight: 584000 } } };
  const schedule = { network: 'test', source: 'node-upgrade-schedule', nu7Height: 1701, eras: [{ height: 0, seconds: 75 }, { height: 1701, seconds: 25 }] };
  const { pool } = chainPool({ tip: 4000, before: 75, daysRows });
  const payload = await loadBlockSpeed({ pool, info, schedule, now });
  assert.deepEqual(payload.days.map(d => [d.date, d.nu7, d.complete, d.targetSeconds]), [
    ['2026-10-20', false, true, 75], ['2026-10-21', false, false, 75], ['2026-10-21', true, false, 25], ['2026-10-22', true, false, 25],
  ]);
  assert.equal(payload.days[0].averageSeconds, 75);
});

test('once NU7 is older than the history, the week before activation is still returned', async () => {
  const tip = 3700000; const nu7 = 3543405;
  const { pool, queries } = chainPool({ tip, nu7, before: 75, after: 25 });
  const mainnetNu7 = { chain: 'main', blocks: tip, upgrades: { b: { name: 'Blossom', activationheight: 653600 }, n: { name: 'NU7', activationheight: nu7 } } };
  const schedule = networkSchedule(mainnetNu7);
  const activationTimestamp = nowTs - (tip - nu7) * 25;
  const activationDay = Math.floor(activationTimestamp / DAY) * DAY;
  const realQuery = pool.query;
  pool.query = async (sql, params = []) => {
    if (sql === DAYS_SQL && params[1] === nu7 - 1) {
      queries.push({ sql, params });
      return { rows: Array.from({ length: 8 }, (_, i) => ({ day_start: String(activationDay - (7 - i) * DAY), nu7: false, first_height: 1, last_height: 1152,
        intervals: 1152, elapsed: '86400', median: 52, p90: 172 })) };
    }
    return realQuery(sql, params);
  };
  const payload = await loadBlockSpeed({ pool, info: mainnetNu7, schedule, now });
  const baselineQuery = queries.find(q => q.sql === DAYS_SQL && q.params[1] === nu7 - 1);
  assert.deepEqual(baselineQuery.params.slice(2), [activationDay - 7 * DAY, nu7]);
  const baseline = payload.days.filter(d => d.start < activationDay + DAY);
  assert.equal(baseline.length, 8);
  assert.deepEqual(baseline.map(d => d.complete), [...Array(7).fill(true), false], 'the activation day itself is split, never complete');

  const { pool: recent, queries: recentQueries } = chainPool({ tip: 4000, before: 75 });
  const recentInfo = { chain: 'test', blocks: 4000, upgrades: {} };
  await loadBlockSpeed({ pool: recent, info: recentInfo, schedule: { network: 'test', source: 'node-upgrade-schedule', nu7Height: 3900, eras: [{ height: 0, seconds: 75 }, { height: 3900, seconds: 25 }] }, now });
  assert.equal(recentQueries.filter(q => q.sql === DAYS_SQL).length, 1, 'no extra query while history still covers the baseline');
});

test('mainnet without NU7 reports no activation or pre-upgrade window', async () => {
  const { pool, queries } = chainPool({ tip: 3526500, before: 75, summaryRow: { first_height: 1, last_height: 8064, first_timestamp: 1, last_timestamp: 2, intervals: 8064, elapsed: 607219, median: 52, p90: 172 } });
  const payload = await loadBlockSpeed({ pool, info: mainnetInfo, schedule: networkSchedule(mainnetInfo), now });
  assert.equal(payload.activation, null);
  assert.equal(payload.windows.beforeUpgrade, null);
  assert.equal(payload.windows.latest.averageSeconds, 75.3);
  assert.equal(queries.filter(q => q.sql === SUMMARY_SQL).length, 1);
  assert.equal(queries.find(q => q.sql === DAYS_SQL).params[3], null);
});

test('a capped scan omits its partial UTC day and cannot publish a truncated seven-day summary', async () => {
  const tip = mainnetInfo.blocks;
  const fromTimestamp = nowTs - 600000;
  const firstStart = Math.floor(fromTimestamp / DAY) * DAY;
  const row = start => {
    const first = Math.max(start, fromTimestamp + 1);
    const last = Math.min(start + DAY - 1, nowTs);
    const intervals = last - first + 1;
    return { day_start: start, nu7: false, first_height: tip - (nowTs - first), last_height: tip - (nowTs - last), intervals, elapsed: intervals, median: 1, p90: 1 };
  };
  const summaryRow = { first_height: tip - 599999, last_height: tip, first_timestamp: fromTimestamp + 1, last_timestamp: nowTs, intervals: 600000, elapsed: 600000, median: 1, p90: 1 };
  const { pool } = chainPool({ tip, before: 1, daysRows: [row(firstStart), row(firstStart + DAY)], summaryRow });
  const result = await loadBlockSpeed({ pool, info: mainnetInfo, schedule: networkSchedule(mainnetInfo), now });
  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.fromTimestamp, fromTimestamp);
  assert.deepEqual(result.days.map(day => day.complete), [false, true]);
  assert.equal(result.windows.latest, null, 'a scan shorter than seven days is not a complete seven-day observation');
  const story = load('lib/block-speed.ts').buildSpeedStory(result);
  assert.ok(!story.points.some(point => point.kind === 'measured' && point.date === result.days[0].date));
  assert.ok(story.points.some(point => point.kind === 'measured' && point.date === result.days[1].date));
});

test('capped thirty-day history retains a fully covered seven-day summary', async () => {
  const tip = mainnetInfo.blocks;
  const summaryRow = { first_height: tip - 302399, last_height: tip, first_timestamp: nowTs - 604798, last_timestamp: nowTs, intervals: 302400, elapsed: 604800, median: 2, p90: 2 };
  const { pool } = chainPool({ tip, before: 2, summaryRow });
  const result = await loadBlockSpeed({ pool, info: mainnetInfo, schedule: networkSchedule(mainnetInfo), now });
  assert.equal(result.coverage.complete, false);
  assert.ok(result.coverage.fromTimestamp < nowTs - 7 * DAY);
  assert.equal(result.windows.latest.averageSeconds, 2);
});

test('a capped history still measures a newly active era when its activation predecessor is covered', async () => {
  const tip = testnetInfo.blocks;
  const summaryRow = { first_height: 4465026, last_height: tip, first_timestamp: nowTs - (tip - 4465026), last_timestamp: nowTs, intervals: tip - 4465026 + 1, elapsed: tip - 4465026 + 1, median: 1, p90: 1 };
  const { pool } = chainPool({ tip, nu7: 4465026, before: 1, after: 1, summaryRow });
  const result = await loadBlockSpeed({ pool, info: testnetInfo, schedule: networkSchedule(testnetInfo), now });
  assert.equal(result.coverage.complete, false);
  assert.ok(result.coverage.fromTimestamp > nowTs - 7 * DAY, 'the cap starts inside the calendar week');
  assert.ok(result.activation.timestamp > result.coverage.fromTimestamp, 'the full active era is still covered');
  assert.equal(result.windows.latest.averageSeconds, 1);
  assert.equal(result.windows.latest.targetSeconds, 25);
});

test('v1 block-speed route shares one computation and does not cache failures', async t => {
  const express = require('express');
  const createV1Router = require('../api/v1');
  const { registerNetworkReadinessRoutes } = require('../api/routes/network-readiness');
  const source = express();
  let rpcCalls = 0; let failRpc = true;
  source.locals.pool = chainPool({ tip: 3526500, before: 75 }).pool;
  source.locals.callZebraRPC = async method => {
    assert.equal(method, 'getblockchaininfo');
    rpcCalls++;
    if (failRpc) throw new Error('fixture unavailable');
    return mainnetInfo;
  };
  registerNetworkReadinessRoutes(source);
  const upstream = source.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const router = createV1Router({ API_V1_ENABLED: 'true', API_V1_LAUNCHED: 'true', NEXT_PUBLIC_NETWORK: 'mainnet',
    V1_INTERNAL_API_BASE_URL: `http://127.0.0.1:${upstream.address().port}`, V1_INTERNAL_SERVICE_KEY: '' });
  const app = express(); app.use('/v1', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {
    router.__stopRateLimiters?.();
    server.closeAllConnections(); upstream.closeAllConnections();
    await Promise.all([server, upstream].map(s => new Promise(resolve => s.close(resolve))));
  });
  const url = `http://127.0.0.1:${server.address().port}/v1/network/block-speed`;
  assert.equal((await fetch(url)).status, 503);
  failRpc = false;
  const responses = await Promise.all([fetch(url), fetch(url), fetch(url)]);
  assert.deepEqual(responses.map(r => r.status), [200, 200, 200]);
  const { data } = await responses[0].json();
  assert.equal(data.network, 'main');
  assert.equal(data.source, 'canonical-block-header-timestamps');
  assert.equal(rpcCalls, 2, 'the failure was retried once and concurrent requests shared one computation');
  assert.equal((await fetch(`${url}?period=7d`)).status, 400, 'unknown query parameters are rejected at the v1 boundary');
});

const speed = load('lib/block-speed.ts');
const summary = (averageSeconds, medianSeconds, p90Seconds, targetSeconds) => ({ fromHeight: 1, toHeight: 2, fromTimestamp: 1, toTimestamp: 2, intervals: 100, averageSeconds, medianSeconds, p90Seconds, targetSeconds });
const day = (date, nu7, averageSeconds, complete = true) => ({ date, start: Date.parse(`${date}T00:00:00Z`) / 1000, nu7, targetSeconds: nu7 ? 25 : 75, firstHeight: 10, lastHeight: 20, intervals: 10, averageSeconds, medianSeconds: 1, p90Seconds: 2, complete });
const payload = (network, overrides) => ({ network, observedAt: '2026-10-22T00:00:00.000Z', indexedHeight: 5, tipTimestamp: 5, schedule: { nu7Height: null },
  activation: null, coverage: { fromTimestamp: 1, complete: true, historyDays: 30 }, days: [], windows: { latest: null, beforeUpgrade: null }, ...overrides });

const panel = (story, variant) => renderToStaticMarkup(React.createElement(load('components/network/BlockSpeedPanel.tsx').BlockSpeedPanel, { story, variant }));
const linkedBars = html => (html.match(/<a [^>]*class="cadence-link"/g) || []).length;

test('before mainnet activation, mainnet shows its own measured days, then the consensus target', () => {
  const mainnet = payload('main', { tipTimestamp: nowTs, indexedHeight: 3526500,
    days: [day('2026-10-20', false, 75.2), day('2026-10-21', false, 75.6), day('2026-10-22', false, 75.7, false)], windows: { latest: summary(75.3, 52, 172, 75), beforeUpgrade: null } });
  const testnet = payload('test', { activation: { height: 4465026, timestamp: 1 }, schedule: { nu7Height: 4465026 }, windows: { latest: summary(25, 18, 54, 25), beforeUpgrade: summary(10, 2, 28, 75) } });
  const story = speed.buildSpeedStory(speed.readBlockSpeed(mainnet, 'main'), speed.readBlockSpeed(testnet, 'test'));
  assert.equal(story.phase, 'upcoming');
  assert.equal(story.before.averageSeconds, 75.3);
  assert.equal(story.after, null, 'nothing about NU7 is presented as a mainnet measurement');
  assert.equal(speed.nu7Average(story), 25);
  assert.deepEqual(story.activation, { height: 3543405, date: '2026-11-05', status: 'announced' });
  const measured = story.points.filter(p => p.kind === 'measured');
  const projected = story.points.filter(p => p.kind === 'projected');
  assert.deepEqual(measured.map(p => p.date), ['2026-10-20', '2026-10-21'], 'today is incomplete and not measured');
  assert.equal(projected[0].date, '2026-10-22');
  assert.ok(projected.filter(p => !p.nu7).every(p => p.averageSeconds === 75 && p.date < '2026-11-05'));
  assert.deepEqual(projected.filter(p => p.nu7).map(p => p.averageSeconds), Array(7).fill(25));
  assert.equal(projected.find(p => p.nu7).date, '2026-11-05');
  assert.equal(story.testnetNu7.averageSeconds, 25, 'testnet is supporting evidence only');
  assert.equal(speed.formatWait(speed.confirmationSeconds(75.3, 10)), '12.6 min');
  assert.equal(speed.formatWait(speed.confirmationSeconds(25, 10)), '4.2 min');

  const html = panel(story);
  assert.match(html, /NU7 · 25-second block target · block #3,543,405/);
  assert.match(html, /7-day average → NU7 target/);
  assert.match(html, /around November 5, 2026/);
  assert.match(html, /href="\/network\/block-speed"/);
  assert.match(html, /75\.3s/);
  assert.match(html, /Average block/);
  assert.match(html, /Typical gap/);
  const stats = html.match(/<dl\b[\s\S]*?<\/dl>/)[0];
  assert.doesNotMatch(stats, /Received funds spendable|\d+(?:\.\d+)? min/, 'summary metrics describe block timing rather than repeating wallet waits');
  assert.match(html, /Outlined bars show targets/);
  assert.match(html, /NU7 target/);
  assert.doesNotMatch(html, /Measured with NU7/, 'upcoming mainnet does not claim measured NU7 timing');
  assert.equal(linkedBars(html), 2, 'only measured days link to blocks');

  const scheduled = speed.buildSpeedStory({ ...speed.readBlockSpeed(mainnet, 'main'), schedule: { nu7Height: 3526500 + 1152 } });
  assert.deepEqual(scheduled.activation, { height: 3527652, date: '2026-10-23', status: 'scheduled' }, 'the serving-node schedule wins, dated at the current target');
});

test('after mainnet activation, measured days replace the projection; the activation day and today show at once', () => {
  const sized = (d, intervals) => ({ ...d, intervals, firstHeight: 1000, lastHeight: 1000 + intervals - 1 });
  const mainnet = payload('main', { activation: { height: 3543405, timestamp: Date.parse('2026-11-05T10:00:00Z') / 1000 }, schedule: { nu7Height: 3543405 },
    days: [sized(day('2026-11-04', false, 75), 1152), sized(day('2026-11-05', false, 76, false), 480), sized(day('2026-11-05', true, 26, false), 2016),
      sized(day('2026-11-06', true, 25), 3456), sized(day('2026-11-07', true, 24.8, false), 900)],
    windows: { latest: summary(25.2, 18, 55, 25), beforeUpgrade: summary(75.1, 52, 171, 75) } });
  const story = speed.buildSpeedStory(speed.readBlockSpeed(mainnet, 'main'));
  assert.equal(story.phase, 'active');
  assert.equal(story.after.averageSeconds, 25.2);
  assert.equal(story.before.averageSeconds, 75.1);
  assert.deepEqual(story.points.map(p => [p.date, p.nu7, p.segment ?? null, p.inProgress ?? false]), [
    ['2026-11-04', false, null, false], ['2026-11-05', false, 'before-nu7', false], ['2026-11-05', true, 'nu7', false],
    ['2026-11-06', true, null, false], ['2026-11-07', true, null, true],
  ], 'both sides of the activation day and today so far are drawn');
  assert.equal(story.activation.date, '2026-11-05');
  const today = speed.buildSpeedStory(speed.readBlockSpeed({ ...mainnet, days: mainnet.days.slice(0, 3) }, 'main'));
  assert.deepEqual(today.points.slice(1).map(p => [p.segment, p.inProgress ?? false]), [['before-nu7', false], ['nu7', true]],
    'on activation day only the NU7 side is still filling');
  assert.match(panel(story, 'full'), /Mainnet · NU7 active since block #3,543,405, November 5, 2026/);
  assert.doesNotMatch(panel(story, 'full'), /Target projection/, 'active mainnet days are measured rather than projected');

  const early = speed.buildSpeedStory(speed.readBlockSpeed({ ...mainnet, days: [...mainnet.days.slice(0, 4), sized(day('2026-11-07', true, 12, false), 8)] }, 'main'));
  assert.ok(!early.points.some(p => p.date === '2026-11-07'), 'a day with a few early blocks is not drawn as a trend');
});

test('active mainnet always keeps a pre-NU7 week beside the latest NU7 days', () => {
  const dates = n => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10));
  const pre = dates(10).map(date => ({ ...day(date, false, 75), intervals: 1152 }));
  const post = dates(40).slice(10).map(date => ({ ...day(date, true, 25), intervals: 3456 }));
  const story = speed.buildSpeedStory(speed.readBlockSpeed(payload('main', { activation: { height: 3543405, timestamp: pre.at(-1).start + DAY },
    schedule: { nu7Height: 3543405 }, days: [...pre, ...post], windows: { latest: summary(25, 18, 55, 25), beforeUpgrade: summary(75, 52, 171, 75) } }), 'main'));
  assert.equal(story.points.length, 21);
  assert.equal(story.points.filter(p => !p.nu7).length, speed.PRE_NU7_DAYS);
  assert.equal(story.points.at(-1).date, post.at(-1).date, 'the newest NU7 day is kept');
  assert.equal(story.points[speed.PRE_NU7_DAYS - 1].date, pre.at(-1).date, 'the baseline is the week just before NU7');
});

test('the daily chart stacks an activation day for blocks per day and fades today', () => {
  const { BlockSpeedChart } = load('components/network/BlockSpeedChart.tsx');
  const point = (date, nu7, extra = {}) => ({ key: `${date}-${nu7}`, date, nu7, kind: 'measured', averageSeconds: nu7 ? 25 : 75, targetSeconds: nu7 ? 25 : 75, lastHeight: 10, blocks: nu7 ? 2000 : 400, ...extra });
  const points = [point('2026-11-04', false), point('2026-11-05', false, { segment: 'before-nu7' }), point('2026-11-05', true, { segment: 'nu7', inProgress: true })];
  const render = metric => renderToStaticMarkup(React.createElement(BlockSpeedChart, { points, activation: { height: 1, date: '2026-11-05', status: 'active' }, metric }));
  const blocks = render('blocks');
  assert.equal(linkedBars(blocks), 2, 'one column per UTC day');
  assert.match(blocks, /400 blocks before NU7 \+ 2,000 with NU7 so far today/);
  assert.equal((blocks.match(/data-day-segment="(before-nu7|nu7)"/g) || []).length, 2);
  const wait = render('wait');
  assert.equal(linkedBars(wait), 3, 'each side of activation keeps its own average');
  assert.match(wait, /before NU7 activation · average block 75s/);
  assert.match(wait, /class="speed-bar opacity-50"/);
  assert.match(wait, /Today so far/);
});

test('per-block view keeps the pre-NU7 average once only NU7 blocks are shown', () => {
  const { BlockSpeedLiveChart } = load('components/network/BlockSpeedLiveChart.tsx');
  const blocks = Array.from({ length: 60 }, (_, i) => ({ height: 2000 + i, timestamp: 1000 + i * 25, intervalSeconds: 25, targetSeconds: 25, rollingSeconds: 25 }));
  const html = renderToStaticMarkup(React.createElement(BlockSpeedLiveChart, { blocks, nu7Height: 1500, beforeSeconds: 75.4 }));
  assert.match(html, /data-before-nu7-average="true"/);
  assert.match(html, /Before NU7: 75\.4s average/);
  const straddling = renderToStaticMarkup(React.createElement(BlockSpeedLiveChart, { blocks, nu7Height: 2030, beforeSeconds: 75.4 }));
  assert.doesNotMatch(straddling, /data-before-nu7-average/, 'real pre-NU7 bars make the line unnecessary');
});

test('testnet shows its own NU7 days and marks the minimum-difficulty era as not comparable', () => {
  const testnet = payload('test', { activation: { height: 4465026, timestamp: Date.parse('2026-10-04T08:00:00Z') / 1000 }, schedule: { nu7Height: 4465026 },
    days: [day('2026-10-03', false, 4.9), day('2026-10-21', true, 25.1), day('2026-10-22', true, 24.6, false)],
    windows: { latest: summary(25, 18, 54, 25), beforeUpgrade: summary(10, 2, 28, 75) } });
  const story = speed.buildSpeedStory(speed.readBlockSpeed(testnet, 'test'));
  assert.equal(story.network, 'testnet');
  assert.equal(story.before, null, 'testnet pre-NU7 history is never a baseline');
  assert.equal(story.irregular.medianSeconds, 2);
  assert.deepEqual(story.points.map(p => [p.date, p.kind]), [['2026-10-03', 'irregular'], ['2026-10-21', 'measured']]);
  const html = panel(story);
  assert.match(html, /Testnet · NU7 active since block #4,465,026, October 4, 2026/);
  assert.match(html, /Typical gap/);
  assert.match(html, /18s/);
  assert.match(html, /Earlier testnet · irregular/);
  assert.doesNotMatch(html, /→<\/span>/, 'no before/after arrows on testnet');
});

test('malformed or wrong-network payloads are rejected and unavailable values stay unavailable', () => {
  assert.equal(speed.readBlockSpeed(payload('test'), 'main'), null);
  assert.equal(speed.readBlockSpeed({ ...payload('main'), days: [{ date: 'bad' }] }, 'main'), null);
  assert.equal(speed.buildSpeedStory(null, payload('test')), null);
  const story = speed.buildSpeedStory(payload('main', { tipTimestamp: nowTs }));
  assert.equal(story.before, null);
  assert.equal(speed.formatWait(speed.confirmationSeconds(null, 10)), '—');
  assert.equal(story.points.filter(p => !p.nu7).length, 0, 'no pre-NU7 projection without a known current target');
  assert.match(panel(story, 'full'), /—/);
  assert.match(panel(null), /Block speed observations are unavailable/);
});

test('daily chart stacks first confirmation and nine more to the ten-confirmation wait', () => {
  const points = [
    { key: 'pre', date: '2026-10-20', nu7: false, kind: 'measured', averageSeconds: 75, targetSeconds: 75, lastHeight: 100 },
    { key: 'nu7', date: '2026-10-21', nu7: true, kind: 'projected', averageSeconds: 25, targetSeconds: 25, lastHeight: null },
  ];
  const html = renderToStaticMarkup(React.createElement(load('components/network/BlockSpeedChart.tsx').BlockSpeedChart, { points, activation: null }));
  assert.match(html, /<svg[^>]*aria-label="Daily confirmation waits in minutes: first confirmation and 10 confirmations total/);
  assert.match(html, /<text[^>]*>0m<\/text>/, 'the y-axis uses elapsed minutes');
  assert.match(html, /aria-label="Oct 20[^"]*average block 75s[^"]*first confirmation 75s[^"]*10 confirmations 12\.5 min/);
  assert.match(html, /Oct 21[^<]*25s (?:block )?target/);
  assert.match(html, /First confirmation/);
  assert.match(html, /9 more confirmations/);
  assert.equal(linkedBars(html), 1, 'only the observed day links to its block');
  const attributes = [...html.matchAll(/<rect([^>]+)>/g)].map(match => match[1]);
  const attribute = (attrs, name) => attrs.match(new RegExp(`\\b${name}="([^"]+)"`))[1];
  const [remaining, first, projectedRemaining, projectedFirst] = attributes;
  assert.equal(attribute(first, 'data-confirmation-segment'), 'first');
  assert.equal(attribute(remaining, 'data-confirmation-segment'), 'remaining');
  assert.equal(attribute(first, 'class'), 'fill-cipher-gold');
  assert.equal(attribute(remaining, 'class'), 'fill-muted');
  const firstHeight = Number(attribute(first, 'height'));
  const remainingHeight = Number(attribute(remaining, 'height'));
  assert.ok(Math.abs(firstHeight / (firstHeight + remainingHeight) - 0.1) < 1e-12, 'the first confirmation occupies one tenth of the total wait');
  assert.ok(Math.abs(Number(attribute(remaining, 'y')) + remainingHeight - Number(attribute(first, 'y'))) < 1e-12, 'the nine remaining confirmations meet the first without a gap or overlap');
  for (const projected of [projectedRemaining, projectedFirst]) {
    assert.match(attribute(projected, 'class'), /fill-none stroke-/);
    assert.equal(attribute(projected, 'stroke-dasharray'), '3 2');
  }
  const measuredY = Number(attribute(remaining, 'y'));
  const targetY = Number(html.match(/<line[^>]*\by1="([\d.]+)"[^>]*class="stroke-secondary"/)[1]);
  assert.equal(measuredY, targetY, 'the full ten-confirmation stack lies on its matching block target');
});

test('current block target label sits beside Today while the NU7 target stays in its own era', () => {
  const points = [
    { key: 'measured', date: '2026-10-19', nu7: false, kind: 'measured', averageSeconds: 75, targetSeconds: 75, lastHeight: 100 },
    { key: 'today', date: '2026-10-20', nu7: false, kind: 'projected', averageSeconds: 75, targetSeconds: 75, lastHeight: null },
    { key: 'tomorrow', date: '2026-10-21', nu7: false, kind: 'projected', averageSeconds: 75, targetSeconds: 75, lastHeight: null },
    { key: 'nu7', date: '2026-10-22', nu7: true, kind: 'projected', averageSeconds: 25, targetSeconds: 25, lastHeight: null },
  ];
  const html = renderToStaticMarkup(React.createElement(load('components/network/BlockSpeedChart.tsx').BlockSpeedChart, { points, activation: null }));
  const textAttributes = label => html.match(new RegExp(`<text([^>]*)>${label}<\\/text>`))[1];
  const x = attrs => Number(attrs.match(/\bx="([\d.]+)"/)[1]);
  const target = textAttributes('75s blocks');
  assert.match(target, /text-anchor="start"/);
  assert.ok(Math.abs(x(target) - x(textAttributes('Today'))) <= 8, 'the current target label is beside the projection start');
  assert.ok(x(target) < x(textAttributes('NU7')), 'the current target label does not sit at the upgrade boundary');
  const nu7Target = textAttributes('25s blocks');
  assert.ok(x(nu7Target) > x(textAttributes('NU7')), 'the NU7 target label stays in the NU7 interval');
  assert.match(nu7Target, /text-anchor="end"/);
});

const pageImports = {
  'server-only': {},
  '@/components/network/BlockTimeChart': { BlockTimeChart: () => null },
  '@/lib/isr-fallback': { retainLastGoodOrBuildFallback: (_fallback, error) => { throw error; } },
};

test('block-speed metadata keeps canonical and social identity on the selected network', async () => {
  const previous = process.env.NEXT_PUBLIC_NETWORK;
  try {
    for (const [network, origin] of [
      ['mainnet', 'https://zecblock.com'],
      ['testnet', 'https://testnet.zecblock.com'],
      ['crosslink-testnet', 'https://crosslink.zecblock.com'],
    ]) {
      process.env.NEXT_PUBLIC_NETWORK = network;
      const page = load('app/network/block-speed/page.tsx', {
        ...pageImports,
        '@/lib/block-speed-server': { loadBlockSpeedSnapshot: async () => ({ host: null, story: null }) },
      });
      const metadata = await page.generateMetadata();
      const canonical = `${origin}/network/block-speed`;
      assert.equal(metadata.alternates.canonical, canonical);
      assert.equal(metadata.robots.index, network === 'mainnet');
      assert.equal(metadata.robots.follow, true);
      assert.equal(metadata.openGraph.url, canonical);
      assert.equal(metadata.openGraph.title, metadata.title);
      assert.equal(metadata.openGraph.description, metadata.description);
      assert.equal(metadata.openGraph.siteName, 'ZecBlock');
      assert.deepEqual(metadata.openGraph.images, [{ url: `${canonical}/image?v=2027-01-01`, width: 1200, height: 675, alt: 'Zcash daily block speed and NU7 · ZecBlock' }]);
      assert.equal(metadata.twitter.card, 'summary_large_image');
      assert.equal(metadata.twitter.title, metadata.title);
      assert.deepEqual(metadata.twitter.images, metadata.openGraph.images);
    }
    const entries = require('./load-sitemaps').getStaticSitemapEntries('core', 'https://zecblock.com', []);
    assert.equal(entries.filter(entry => entry.url === 'https://zecblock.com/network/block-speed').length, 1);
    assert.ok(!entries.some(entry => /\/network\/block-speed\//.test(entry.url)), 'the image asset is not a content sitemap URL');
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_NETWORK;
    else process.env.NEXT_PUBLIC_NETWORK = previous;
  }
});

test('server-rendered block-speed content has one heading, linked sections and the shared chart action', async () => {
  const host = payload('main', { tipTimestamp: nowTs, days: [day('2026-10-21', false, 75.3)], windows: { latest: summary(75.3, 52, 172, 75), beforeUpgrade: null } });
  let story = speed.buildSpeedStory(host);
  const page = load('app/network/block-speed/page.tsx', {
    ...pageImports,
    '@/lib/seo': { getNetwork: () => 'mainnet', getBaseUrl: () => 'https://zecblock.com' },
    '@/lib/block-speed-server': { loadBlockSpeedSnapshot: async () => ({ host, story }) },
  });
  const html = renderToStaticMarkup(await page.default());
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.match(html, /<h1[^>]*>Zcash block speed<\/h1>/);
  assert.match(html, /href="\/network"/);
  for (const section of ['daily', 'distribution', 'confirmations', 'live', 'method']) {
    assert.match(html, new RegExp(`href="#${section}"`));
    assert.match(html, new RegExp(`id="${section}"`));
  }
  assert.match(html, /<button[^>]*aria-label="Share Zcash block speed"/);
  assert.doesNotMatch(html, /<a[^>]*href="\/network\/block-speed\/image"/, 'image export is an action in the shared chart control');
  const confirmations = html.match(/<section id="confirmations"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(confirmations, /<details\b/, 'the wallet guide is visible without opening a disclosure');
  assert.doesNotMatch(confirmations, /<summary\b/, 'the wallet guide has no disclosure toggle');
  assert.match(confirmations, /Wallet confirmation guide/);
  const rows = confirmations.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/)[1];
  assert.equal((rows.match(/<tr\b/g) || []).length, 3, 'the table only compares confirmation depths');
  for (const label of ['First confirmation', '3 confirmations', '10 confirmations']) assert.ok(rows.includes(label), label);
  assert.doesNotMatch(confirmations, /Typical gap|Slow blocks|Median time between blocks|1 gap in 10/);
  assert.match(rows, /12\.6 min/);
  assert.match(rows, /4\.2 min/);
  const schema = JSON.parse(html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
  assert.equal(schema.url, 'https://zecblock.com/network/block-speed');
  assert.equal(schema.isPartOf['@id'], 'https://zecblock.com/#website');

  story = { ...story, network: 'testnet', phase: 'active', before: null, after: null };
  const unavailable = renderToStaticMarkup(await page.default());
  assert.doesNotMatch(unavailable, /href="#confirmations"/);
  assert.doesNotMatch(unavailable, /id="confirmations"/);
});

test('block-speed image keeps Crosslink absent and outages uncached, then recovers on the next request', async () => {
  let network = 'crosslink-testnet';
  let calls = 0;
  let imageTree;
  let snapshot = { host: null, story: null };
  const route = load('app/network/block-speed/image/route.tsx', {
    '@/lib/seo': { getNetwork: () => network },
    '@/lib/block-speed-server': { loadBlockSpeedSnapshot: async () => { calls++; return snapshot; } },
    'node:fs/promises': { readFile: async () => Buffer.from('fixture asset') },
    'next/og': { ImageResponse: class extends Response { constructor(tree, options) { super('', options); imageTree = tree; } } },
  });
  assert.equal((await route.GET()).status, 404);
  assert.equal(calls, 0, 'Crosslink does not fetch an unsupported image');
  network = 'mainnet';
  const unavailable = await route.GET();
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('Cache-Control'), 'no-store');
  assert.equal(unavailable.headers.get('Retry-After'), '60');
  const host = payload('main', { tipTimestamp: nowTs, days: [day('2026-10-21', false, 75.3)], windows: { latest: summary(75.3, 52, 172, 75), beforeUpgrade: null } });
  snapshot = { host, story: speed.buildSpeedStory(host) };
  const recovered = await route.GET();
  assert.equal(recovered.status, 200);
  assert.equal(calls, 2);
  assert.match(recovered.headers.get('Cache-Control'), /max-age=300/);
  assert.equal(recovered.headers.get('X-Robots-Tag'), 'noindex');
  const imageHtml = renderToStaticMarkup(imageTree);
  assert.match(imageHtml, /expected minutes/);
  assert.match(imageHtml, /First confirmation/);
  assert.match(imageHtml, /9 more confirmations/);
  assert.match(imageHtml, /10 confirmations: 12\.6 min/);
  assert.match(imageHtml, /4\.2 min at the NU7 target/);
  assert.doesNotMatch(imageHtml, /seconds per block/, 'the exported image uses the same stacked confirmation metric');
  snapshot = { host, story: { ...snapshot.story, points: [] } };
  assert.equal((await route.GET()).status, 503, 'an empty chart does not become a cached image');
});

test('blocks-per-day view keeps the NU7 marker and clips irregular testnet days to the comparable scale', () => {
  const point = (date, nu7, kind, blocks, target) => ({ key: date, date, nu7, kind, averageSeconds: 86400 / blocks, targetSeconds: target, lastHeight: 1, blocks });
  const points = [point('2026-10-01', false, 'irregular', 17000, 75), point('2026-10-05', true, 'measured', 3400, 25), point('2026-10-06', true, 'measured', 3460, 25)];
  const html = renderToStaticMarkup(React.createElement(load('components/network/BlockSpeedChart.tsx').BlockSpeedChart, { points, activation: null, metric: 'blocks' }));
  assert.match(html, /aria-label="Blocks mined per UTC day/);
  assert.match(html, /<text[^>]*>4k<\/text>/, 'scaled to the comparable NU7 days, not the 17k irregular day');
  assert.equal((html.match(/data-clipped="true"/g) || []).length, 1);
  assert.match(html, /Oct 1 · minimum-difficulty era · 17,000 blocks/);
  assert.match(html, /fill-cipher-gold[^"]*"/);
  assert.match(html, /NU7 activation|Estimated NU7 activation/);
});

test('NU7 cards draw only authoritative facts', () => {
  const cards = load('lib/nu7-cards.ts');
  assert.equal(cards.zatHeadline('811560160', 'TAZ'), '8.11 TAZ');
  assert.equal(cards.zatHeadline('-1', 'ZEC'), '-0.0000 ZEC');
  assert.equal(cards.zatHeadline('1467004', 'ZEC'), '0.0146 ZEC', 'early NSM growth is truncated, not flattened to 0.01');
  assert.equal(cards.zatHeadline('36859912524', 'ZEC'), '368.59 ZEC');

  // Minutes after activation the NU7 side is the pace so far, never a "7-day average".
  const window = (from, to, intervals, averageSeconds) => ({ fromHeight: 1, toHeight: 1 + intervals, fromTimestamp: from, toTimestamp: to, intervals,
    averageSeconds, medianSeconds: averageSeconds, p90Seconds: averageSeconds, targetSeconds: 25 });
  const day = (date, blocks) => ({ key: date, date, nu7: false, kind: 'measured', averageSeconds: 86400 / blocks, targetSeconds: 75, lastHeight: 1, blocks });
  const early = cards.blocksCard({ network: 'mainnet', phase: 'active', before: window(0, 604800, 8021, 75.4), after: window(1000, 1000 + 4100, 83, 49.4),
    points: [day('2026-11-04', 1146), day('2026-11-05', 1151)], irregular: null, activation: null, testnetNu7: null, tipHeight: 1 });
  assert.equal(early.headline, '1,146 → 1,749');
  assert.equal(early.caption, 'blocks per day, NU7 pace so far');
  assert.equal(early.detail, '7-day average before NU7 → first 83 NU7 blocks (1.1 h); target 3,456 a day.');
  assert.doesNotMatch(early.detail, /7-day averages/);
  assert.deepEqual(early.visual.bars.at(-1), { value: 1749, nu7: true, projected: true }, 'the NU7 pace so far is an outlined gold bar');
  const week = cards.blocksCard({ network: 'mainnet', phase: 'active', before: window(0, 604800, 8021, 75.4), after: window(0, 8 * 86400, 27000, 25.6),
    points: [day('2026-11-05', 1151), { ...day('2026-11-07', 3375), nu7: true }], irregular: null, activation: null, testnetNu7: null, tipHeight: 1 });
  assert.equal(week.detail, 'Measured 7-day averages before NU7 and with NU7.');
  assert.equal(week.visual.bars.filter(bar => bar.projected).length, 0, 'full NU7 days replace the pace-so-far bar');
  assert.equal(cards.nsmCard('mainnet', { reserve: { growthSinceNu7Zat: null } }), null, 'no NSM card before activation');
  assert.equal(cards.readinessCard('mainnet', { referenceUpgrade: 'NU6.3', readinessPct: 100, totalActive: 5 }), null, 'old NU6.3 readiness is never shown as NU7');
  const ready = cards.readinessCard('mainnet', { referenceUpgrade: 'NU7', latestProtocol: 170190, readinessPct: 61.3, latestCount: 285, totalActive: 465 });
  assert.equal(ready.headline, '61.3%');
  assert.match(ready.detail, /285 of 465 nodes report protocol 170190/);
});

test('fast-versus-slow buckets validate, scale with the target and compare with a random-arrival model', () => {
  const buckets = (target, counts) => [0.25, 1, 2, 4, null].map((upToTarget, index) => ({
    key: ['super-fast', 'fast', 'slow', 'very-slow', 'long-wait'][index], upToTarget, upToSeconds: upToTarget == null ? null : target * upToTarget, blocks: counts[index] }));
  assert.deepEqual([0, 1, 2, 3, 4].map(i => speed.bucketRange(buckets(75, [1, 1, 1, 1, 1]), i)), ['< 19s', '19–75s', '75–150s', '150s–5 min', '≥ 5 min']);
  assert.deepEqual([0, 1, 2, 3, 4].map(i => speed.bucketRange(buckets(25, [1, 1, 1, 1, 1]), i)), ['< 7s', '7–25s', '25–50s', '50–100s', '≥ 100s']);
  const expected = [0, 1, 2, 3, 4].map(speed.expectedBucketShare);
  assert.ok(Math.abs(expected.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.deepEqual(expected.map(v => Math.round(v * 1000) / 10), [22.1, 41.1, 23.3, 11.7, 1.8]);

  const withDistribution = distribution => payload('main', { windows: { latest: { ...summary(75.3, 52, 172, 75), distribution }, beforeUpgrade: null } });
  assert.ok(speed.readBlockSpeed(withDistribution(buckets(75, [1, 2, 3, 4, 5])), 'main'));
  assert.ok(speed.readBlockSpeed(payload('main', { windows: { latest: summary(75.3, 52, 172, 75), beforeUpgrade: null } }), 'main'), 'older responses without buckets remain valid');
  assert.equal(speed.readBlockSpeed(withDistribution(buckets(75, [1, 2, 3, 4, -1])), 'main'), null);
  assert.equal(speed.readBlockSpeed(withDistribution(buckets(75, [1, 2, 3, 4, 5]).slice(1)), 'main'), null);

  const Distribution = load('components/network/BlockSpeedDistribution.tsx').BlockSpeedDistribution;
  const render = story => renderToStaticMarkup(React.createElement(Distribution, { story }));
  const upcoming = speed.buildSpeedStory(speed.readBlockSpeed(withDistribution(buckets(75, [7752, 13820, 8312, 3995, 649])), 'main'));
  const html = render(upcoming);
  assert.match(html, />22%<\/span> of blocks/);
  assert.match(html, /of blocks in the last 7 days arrived in under 19s/);
  assert.match(html, /took 5 min or more/);
  assert.match(html, />62%<\/span> were faster than the 75s target: a thin tail/);
  assert.equal((html.match(/class="speed-spectrum"/g) || []).length, 1);
  assert.equal((html.match(/class="speed-spectrum-expected"/g) || []).length, 4);
  assert.match(html, /Random model 22%/);
  assert.match(html, /34,528 blocks · 75s target/);

  const active = { ...upcoming, phase: 'active', before: upcoming.before, after: { ...summary(25.1, 17, 58, 25), distribution: buckets(25, [5300, 9900, 5600, 2800, 440]) } };
  const activeHtml = render(active);
  assert.equal((activeHtml.match(/class="speed-spectrum"/g) || []).length, 2, 'before and since NU7 share one scale');
  assert.match(activeHtml, /of blocks since NU7 arrived in under 7s/);
  assert.match(activeHtml, /≥ 100s/);
  assert.match(render(null), /distribution is unavailable/);
  assert.match(render({ ...upcoming, before: summary(75.3, 52, 172, 75) }), /distribution is unavailable/, 'an older API response degrades to a status message');
});

test('per-block zoom leads around NU7 activation and the daily chart leads otherwise', () => {
  const story = (tipHeight, activation = { height: 3543405, date: null, status: 'scheduled' }) => ({ tipHeight, activation });
  assert.equal(speed.defaultSpeedZoom(null), 'days');
  assert.equal(speed.defaultSpeedZoom(story(3543405, null)), 'days', 'no activation, nothing to watch');
  assert.equal(speed.defaultSpeedZoom(story(3543405 - 289)), 'days', 'more than ~6 hours of 75s blocks away');
  assert.equal(speed.defaultSpeedZoom(story(3543405 - 288)), 'blocks');
  assert.equal(speed.defaultSpeedZoom(story(3543405)), 'blocks');
  assert.equal(speed.defaultSpeedZoom(story(3543405 + 10367)), 'blocks');
  assert.equal(speed.defaultSpeedZoom(story(3543405 + 10368)), 'days', 'after ~3 days of 25s blocks the daily comparison leads again');
  assert.equal(speed.defaultSpeedZoom({ activation: { height: 1 } }), 'days', 'an older story without a tip height stays daily');
});

test('live blocks keep the newest consecutive run and average the last ten gaps', () => {
  const point = (height, timestamp, targetSeconds = 75) => ({ height, timestamp, intervalSeconds: 999, targetSeconds, averageSeconds: null, intervals: 0 });
  assert.deepEqual(speed.readLiveBlocks({ period: '6h', points: [point(1, 1)] }), [], 'only the per-block period is accepted');
  assert.deepEqual(speed.readLiveBlocks(null), []);
  const points = [point(50, 100), ...Array.from({ length: 12 }, (_, i) => point(100 + i, 1000 + i * 30 + (i === 5 ? 200 : 0)))];
  points.push({ height: 'bad', timestamp: 1 });
  const blocks = speed.readLiveBlocks({ period: 'blocks', points: points.reverse() });
  assert.deepEqual(blocks.map(block => block.height), Array.from({ length: 12 }, (_, i) => 100 + i), 'a height gap starts a new run; invalid points are dropped');
  assert.equal(blocks[0].intervalSeconds, 999, 'the oldest block keeps the API predecessor gap');
  assert.equal(blocks[5].intervalSeconds, 230);
  assert.equal(blocks[6].intervalSeconds, -170, 'backward header times stay visible as negative gaps');
  assert.equal(blocks[9].rollingSeconds, null);
  assert.equal(blocks[10].rollingSeconds, 30, 'ten gaps span the full timestamp difference');
});

test('per-block chart draws one linked bar per block, the NU7 step and the rolling average', () => {
  const block = (height, intervalSeconds, targetSeconds) => ({ height, timestamp: height * 10, intervalSeconds, targetSeconds, rollingSeconds: height >= 105 ? targetSeconds : null });
  const blocks = [...Array.from({ length: 6 }, (_, i) => block(100 + i, i === 2 ? 900 : 70, 75)), ...Array.from({ length: 6 }, (_, i) => block(106 + i, 20, 25))];
  const Chart = load('components/network/BlockSpeedLiveChart.tsx').BlockSpeedLiveChart;
  const html = renderToStaticMarkup(React.createElement(Chart, { blocks, nu7Height: 106 }));
  assert.match(html, /aria-label="Seconds between consecutive blocks, #100 to #111, with the 10-block average"/);
  assert.equal(linkedBars(html), 12);
  assert.match(html, /href="\/block\/106"/);
  assert.equal((html.match(/speed-bar fill-cipher-gold/g) || []).length, 6, 'blocks from the NU7 height on are gold');
  assert.equal((html.match(/speed-bar fill-muted/g) || []).length, 6);
  assert.equal((html.match(/data-clipped="true"/g) || []).length, 1, 'a 900s gap is clipped at four times the 75s target');
  assert.match(html, /<text[^>]*>5m<\/text>/, 'the axis tops out near 4× the highest target, not at the outlier');
  assert.match(html, />NU7<\/text>/);
  assert.match(html, />75s blocks<\/text>/);
  assert.match(html, />25s blocks<\/text>/);
  assert.match(html, /data-rolling-average="true"/);
  assert.match(html, /Block #106 · NU7 · 20s after the previous block · 25s target/);
  const upcoming = renderToStaticMarkup(React.createElement(Chart, { blocks: blocks.slice(0, 6), nu7Height: 106 + 99 }));
  assert.match(upcoming, /NU7 in 100 blocks/);
  assert.doesNotMatch(upcoming, /speed-bar fill-cipher-gold/, 'no block before activation is drawn as NU7');
  assert.match(renderToStaticMarkup(React.createElement(Chart, { blocks: [], nu7Height: null })), /Recent blocks are unavailable/);
});
