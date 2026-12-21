const test = require('node:test');
const assert = require('node:assert/strict');
const { createLivePrice, STATE_KEY } = require('../lib/live-price');

const START = Date.parse('2026-12-21T21:00:00Z');
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const gecko = (usd, at) => json({ zcash: { usd, usd_24h_change: -8.2, usd_market_cap: 1e10, usd_24h_vol: 3e8, last_updated_at: at / 1000 - 20 } });
const limited = (retryAfter = '20') => json({}, 429, retryAfter ? { 'retry-after': retryAfter } : {});

function fakeRedis() {
  const store = new Map();
  return { isOpen: true, store, ttl: null,
    async get(key) { return store.get(key) ?? null; },
    async setEx(key, ttl, value) { this.ttl = ttl; store.set(key, value); } };
}

function setup({ redis = fakeRedis(), env = {} } = {}) {
  const world = { time: START, calls: [], redis, logs: [], headers: null,
    gecko: () => gecko(618.93, world.time),
    ticker: () => json({ price: '620.51', time: new Date(world.time - 1000).toISOString() }),
    stats: () => json({ open: '663.97' }),
    kraken: () => json({ error: [], result: { XZECZUSD: [['620.89', '0.04', (world.time - 2000) / 1000, 'b', 'l', '', 1]], last: '1' } }) };
  const fetchImpl = async (url, options) => {
    const { hostname, pathname } = new URL(url);
    const name = hostname.includes('coingecko') ? 'gecko' : hostname.includes('kraken') ? 'kraken' : pathname.endsWith('/stats') ? 'stats' : 'ticker';
    world.calls.push(name);
    if (name === 'gecko') world.request = { hostname, headers: options.headers };
    await new Promise(setImmediate);
    return world[name]();
  };
  world.start = () => createLivePrice({ getRedis: () => world.redis, fetchImpl, now: () => world.time, env, log: (...args) => world.logs.push(args[0]) });
  world.count = name => world.calls.filter(call => call === name).length;
  return world;
}
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(setImmediate); };

test('CoinGecko supplies the full quote and concurrent visitors share one request', async () => {
  const world = setup();
  const get = world.start();
  const quotes = await Promise.all(Array.from({ length: 50 }, get));
  assert.deepEqual(world.calls, ['gecko']);
  assert.deepEqual(quotes[49], { price: 618.93, change24h: -8.2, marketCapUsd: 1e10, volume24hUsd: 3e8,
    sourceUpdatedAt: START - 20_000, timestamp: START, source: 'coingecko', marketDataUpdatedAt: START });
  world.time += 59_000;
  await get();
  assert.equal(world.count('gecko'), 1);
});

test('restart while rate limited keeps the saved price and does not call CoinGecko', async () => {
  const world = setup();
  await world.start()();
  world.time += 61_000;
  world.gecko = () => limited('300');
  const first = world.start();
  assert.equal((await first()).price, 618.93); // served at once; refresh runs behind it
  await settle();
  assert.equal((await first()).source, 'coinbase');

  world.calls.length = 0;
  world.time += 61_000;
  const restarted = world.start();
  for (let i = 0; i < 147; i++) assert.ok((await restarted()).price > 0);
  await settle();
  assert.equal(world.count('gecko'), 0); // the cooldown survived the restart
  assert.equal(world.count('ticker'), 1);
});

test('with nothing saved, a rate-limited start uses Coinbase, then Kraken', async () => {
  const world = setup();
  world.gecko = () => limited();
  const quote = await world.start()();
  assert.equal(quote.source, 'coinbase');
  assert.equal(quote.price, 620.51);
  assert.ok(Math.abs(quote.change24h - (620.51 / 663.97 - 1) * 100) < 1e-9);
  assert.equal(quote.sourceUpdatedAt, START - 1000);
  assert.equal(quote.marketCapUsd, null);
  assert.equal(quote.marketDataUpdatedAt, null);

  const other = setup();
  other.gecko = () => limited();
  other.ticker = () => json({}, 503);
  const kraken = await other.start()();
  assert.deepEqual([kraken.source, kraken.price, kraken.change24h, kraken.sourceUpdatedAt], ['kraken', 620.89, null, START - 2000]);
});

test('a missing Coinbase 24h figure does not lose the price', async () => {
  const world = setup();
  world.gecko = () => limited();
  world.stats = () => json({}, 500);
  const quote = await world.start()();
  assert.deepEqual([quote.source, quote.change24h], ['coinbase', null]);
});

test('CoinGecko cooldown honors Retry-After within bounds, then CoinGecko returns', async () => {
  for (const [retryAfter, wait] of [['20', 60_000], ['120', 120_000], ['86400', 900_000], [null, 60_000], ['nonsense', 60_000],
    [new Date(START + 180_000).toUTCString(), 180_000]]) {
    const world = setup({ redis: null });
    world.gecko = () => limited(retryAfter);
    const get = world.start();
    await get();
    world.gecko = () => gecko(619, world.time);
    world.time = START + wait - 1;
    await get(); await settle();
    assert.equal(world.count('gecko'), 1, `${retryAfter} retried early`);
    world.time = START + wait + 60_000;
    await get(); await settle();
    assert.equal((await get()).source, 'coingecko', `${retryAfter} never retried`);
  }
});

test('exchange fallback keeps CoinGecko market data with its own time, up to an hour', async () => {
  const world = setup();
  const get = world.start();
  await get();
  world.gecko = () => limited();
  world.time += 10 * 60_000;
  const quote = await get();
  assert.deepEqual([quote.source, quote.marketCapUsd, quote.marketDataUpdatedAt], ['coinbase', 1e10, START]);
  world.time = START + 61 * 60_000;
  assert.equal((await get()).marketCapUsd, null);
});

test('total outage serves the last price with its true age for an hour, then nothing', async () => {
  const world = setup();
  const get = world.start();
  await get();
  for (const name of ['gecko', 'ticker', 'kraken']) world[name] = () => { throw new Error('down'); };
  world.time = START + 30 * 60_000;
  const stale = await get();
  assert.deepEqual([stale.price, stale.timestamp], [618.93, START]);
  world.calls.length = 0;
  for (let i = 0; i < 20; i++) await get();
  assert.equal(world.calls.length, 0); // no retry storm
  world.time = START + 61 * 60_000;
  assert.equal(await get(), null);
});

test('malformed prices are rejected and Redis problems do not break the quote', async () => {
  for (const usd of [0, -1, null, 'abc']) {
    const world = setup();
    world.gecko = () => gecko(usd, world.time);
    assert.equal((await world.start()()).source, 'coinbase');
  }
  const broken = { isOpen: true, async get() { throw new Error('redis'); }, async setEx() { throw new Error('redis'); } };
  assert.equal((await setup({ redis: broken }).start()()).price, 618.93);
  const corrupt = fakeRedis();
  corrupt.store.set(STATE_KEY, '{"quote":{"price":"x","timestamp":' + START + '}}');
  assert.equal((await setup({ redis: corrupt }).start()()).price, 618.93);
});

test('API keys go in headers to the matching CoinGecko host and are never saved', async () => {
  for (const [name, host, header] of [['COINGECKO_DEMO_API_KEY', 'api.coingecko.com', 'x-cg-demo-api-key'], ['COINGECKO_PRO_API_KEY', 'pro-api.coingecko.com', 'x-cg-pro-api-key']]) {
    const world = setup({ env: { [name]: 'test-key' } });
    await world.start()();
    assert.deepEqual([world.request.hostname, world.request.headers], [host, { [header]: 'test-key' }]);
    assert.ok(!world.redis.store.get(STATE_KEY).includes('test-key'));
    assert.equal(world.redis.ttl, 3600);
  }
});
