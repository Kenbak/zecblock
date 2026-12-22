'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { CHUNK_BLOCKS, FULL_SCAN_MS, CANDIDATES_SQL, coverageStore, findUncovered } = require('../lib/subsidy-allocation-coverage');

const hashOf = (height, fork = 0) => (height * 10 + fork).toString(16).padStart(64, '0');

// Blocks from height 100; `missing` holds the heights without allocations.
function harness({ tip = 100 + CHUNK_BLOCKS * 2 + 10, missing = [] } = {}) {
  const chain = { tip, forkFrom: Infinity, missing: new Set(missing) };
  const canonical = height => hashOf(height, height >= chain.forkFrom ? 1 : 0);
  const scans = [];
  const db = { async query(sql, params) {
    if (sql === CANDIDATES_SQL) {
      const [low, high, , limit, excluded] = params;
      scans.push([low, high]);
      return { rows: [...chain.missing].filter(h => h >= low && h <= high && h <= chain.tip && !excluded.includes(canonical(h)))
        .sort((a, b) => a - b).slice(0, limit).map(height => ({ height, hash: canonical(height) })) };
    }
    if (/WHERE height=\$1/.test(sql)) return { rows: params[0] <= chain.tip ? [{ hash: canonical(params[0]) }] : [] };
    const height = Math.min(params[1], chain.tip);
    return { rows: height >= params[0] ? [{ height: String(height), hash: canonical(height) }] : [] };
  } };
  let saved = null;
  const store = { load: async () => saved, save: async value => { saved = value; } };
  const find = (extra = {}) => { scans.length = 0;
    return findUncovered(db, { from: 100, to: chain.tip, chain: 'test', limit: 100, store, now: 1_000_000, ...extra }); };
  return { chain, scans, find, saved: () => saved };
}

test('the first run reads everything in chunks, later runs only new blocks', async () => {
  const h = harness();
  assert.deepEqual(await h.find(), []);
  assert.equal(h.scans.length, 3);
  assert.deepEqual(h.scans[0], [100, 100 + CHUNK_BLOCKS - 1]);
  assert.deepEqual(h.scans.at(-1), [100 + CHUNK_BLOCKS * 2, h.chain.tip]);
  assert.equal(h.saved().height, h.chain.tip);
  await h.find();
  assert.deepEqual(h.scans, [], 'no new block, nothing to read');
  const previous = h.chain.tip;
  h.chain.tip += 3;
  h.chain.missing.add(previous + 2);
  assert.deepEqual((await h.find()).map(row => row.height), [previous + 2]);
  assert.deepEqual(h.scans, [[previous + 1, previous + 3]]);
  assert.equal(h.saved().height, previous, 'a gap is never counted as verified');
});

test('a reorg below the verified block starts over', async () => {
  const h = harness();
  await h.find();
  h.chain.forkFrom = h.chain.tip - 5;
  h.chain.missing.add(h.chain.tip - 4);
  assert.deepEqual((await h.find()).map(row => row.height), [h.chain.tip - 4]);
  assert.equal(h.scans[0][0], 100);
});

test('the whole range is read again every hour, and after an activation or network change', async () => {
  const h = harness();
  await h.find();
  h.chain.missing.add(150);
  assert.deepEqual(await h.find({ now: 1_000_000 + FULL_SCAN_MS - 1 }), []);
  assert.equal((await h.find({ now: 1_000_000 + FULL_SCAN_MS })).length, 1);
  assert.equal((await h.find({ from: 101 })).length, 1);
  assert.equal((await h.find({ chain: 'main' })).length, 1);
  assert.equal((await h.find({ now: 999_999 })).length, 1, 'a clock set back does not extend trust');
});

test('incremental runs do not postpone the hourly full read', async () => {
  const h = harness();
  await h.find();
  h.chain.tip += 1;
  await h.find({ now: 1_000_000 + 60_000 });
  assert.equal(h.saved().fullScanAt, 1_000_000);
});

test('deferred hashes keep the verified point where it was', async () => {
  const h = harness({ missing: [120] });
  assert.deepEqual(await h.find({ excludeHashes: [hashOf(120)] }), []);
  assert.equal(h.saved(), null);
});

test('the limit applies across chunks, oldest first', async () => {
  const h = harness({ missing: [110, 100 + CHUNK_BLOCKS, 101 + CHUNK_BLOCKS] });
  assert.deepEqual((await h.find({ limit: 2 })).map(row => row.height), [110, 100 + CHUNK_BLOCKS]);
});

test('a missing, broken or unwritable coverage file only costs a full read', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'coverage-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'coverage.json');
  const store = coverageStore(file);
  assert.equal(await store.load(), null);
  await fs.writeFile(file, '{broken');
  assert.equal(await store.load(), null);
  await store.save({ version: 1 });
  assert.deepEqual(await store.load(), { version: 1 });
  await coverageStore(path.join(file, 'below-a-file.json')).save({ version: 1 });
});
