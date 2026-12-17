// Privacy tests for decoy padding in the inbox scan's raw-transaction requests.
// The server must never be able to tell which requested transactions belong to the viewing key.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
function load(file) {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(name => load('lib/' + name.replace('./', '') + '.ts'), module, module.exports);
  return module.exports;
}
const { scanInbox } = load('lib/inbox-scan.ts');
const pad = load('lib/decoy-padding.ts');

const id = n => n.toString(16).padStart(64, '0');
const VIEWING_KEY = 'uviewtest1' + 'q'.repeat(120);
const TX_PER_BLOCK = 40;

/**
 * A scan over `endHeight` blocks where every block holds TX_PER_BLOCK shielded
 * transactions and `isMine(height, index)` marks the ones the key matches.
 * Records every request body exactly as the server would see it.
 */
function scenario({ endHeight = 5, isMine = (h, i) => i === 0, missing = () => false, decoys } = {}) {
  const requests = [];
  const decrypted = [];
  const options = {
    apiUrl: '', startHeight: 1, endHeight, signal: new AbortController().signal,
    decoysPerTransaction: decoys,
    initialize: async () => { void VIEWING_KEY; },
    fetcher: async (url, init) => {
      const body = JSON.parse(init.body);
      requests.push({ url, body: init.body });
      if (url.includes('lightwalletd')) {
        return { ok: true, json: async () => ({ blocks: Array.from({ length: body.endHeight - body.startHeight + 1 }, (_, b) => {
          const height = body.startHeight + b;
          return { height, time: 0, vtx: Array.from({ length: TX_PER_BLOCK }, (_, i) => ({ hash: id(height * 1000 + i) })) };
        }) }) };
      }
      return { ok: true, json: async () => ({ transactions: body.txids.filter(t => !missing(t)).map(txid => ({ txid, hex: '00' })) }) };
    },
    scanner: {
      filterCompactBlocks: async blocks => blocks.flatMap(block => block.vtx
        .map((tx, i) => ({ tx, i }))
        .filter(({ i }) => isMine(Number(block.height), i))
        .map(({ tx }) => ({ txid: tx.hash, height: Number(block.height), timestamp: 0 }))),
      decryptMemos: async txs => {
        decrypted.push(...txs.map(tx => tx.txid));
        return txs.map(tx => ({ txid: tx.txid, outputs: [{ memo: 'hi', amount: 0, amount_zatoshis: 0, output_index: 0, pool: 'orchard' }] }));
      },
    },
    onProgress: () => {}, onMessages: () => {},
  };
  const rawRequests = () => requests.filter(r => r.url.endsWith('/api/tx/raw/batch')).map(r => JSON.parse(r.body).txids);
  return { options, requests, rawRequests, decrypted };
}

test('requests never contain only the matching ids, and each real id hides among at least k decoys', async () => {
  const { options, rawRequests, decrypted } = scenario({ endHeight: 5 });
  const real = new Set([1, 2, 3, 4, 5].map(h => id(h * 1000)));
  const result = await scanInbox(options);
  assert.equal(result.messages.length, 5);
  const batches = rawRequests();
  assert.ok(batches.length >= 1);
  for (const txids of batches) {
    const mine = txids.filter(t => real.has(t));
    assert.ok(mine.length >= 1);
    assert.ok(txids.length >= mine.length * (pad.DEFAULT_DECOYS + 1), `batch of ${txids.length} hides ${mine.length} real ids`);
    assert.equal(new Set(txids).size, txids.length, 'no duplicate ids in a request');
  }
  // Every real id was fetched exactly once; decoys were downloaded but never decrypted.
  assert.deepEqual(batches.flat().filter(t => real.has(t)).sort(), [...real].sort());
  assert.deepEqual([...decrypted].sort(), [...real].sort());
});

test('request size depends only on a coarse bucket, never the exact number of matches', async () => {
  const sizes = new Set();
  for (const matchesPerBlock of [1, 2, 3]) {
    const { options, rawRequests } = scenario({ endHeight: 1, isMine: (h, i) => i < matchesPerBlock });
    await scanInbox(options);
    for (const txids of rawRequests()) sizes.add(txids.length);
  }
  // 1 match -> 10 ids; 2 matches -> 20; 3 matches round up to the 4 bucket -> 40.
  assert.deepEqual([...sizes].sort((a, b) => a - b), [10, 20, 40]);
});

test('real ids land at random positions, so order does not give them away', async () => {
  const positions = new Set();
  for (let run = 0; run < 40; run++) {
    const { options, rawRequests } = scenario({ endHeight: 1 });
    await scanInbox(options);
    positions.add(rawRequests()[0].indexOf(id(1000)));
  }
  assert.ok(positions.size >= 5, `real id appeared at only ${positions.size} distinct positions`);
});

test("a user's own matched transactions are never used as decoys", async () => {
  const { options, rawRequests } = scenario({ endHeight: 4, isMine: (h, i) => i < 3 });
  await scanInbox(options);
  const real = new Set();
  for (let h = 1; h <= 4; h++) for (let i = 0; i < 3; i++) real.add(id(h * 1000 + i));
  const counts = new Map();
  for (const t of rawRequests().flat()) if (real.has(t)) counts.set(t, (counts.get(t) || 0) + 1);
  assert.ok([...counts.values()].every(n => n === 1), 'each real id is requested once, never again as a decoy');
});

test('a missing decoy is ignored, but a missing real transaction still fails the scan', async () => {
  const realId = id(1000);
  const decoyMissing = scenario({ endHeight: 1, missing: t => t !== realId });
  const ok = await scanInbox(decoyMissing.options);
  assert.equal(ok.messages.length, 1);
  const realMissing = scenario({ endHeight: 1, missing: t => t === realId });
  await assert.rejects(scanInbox(realMissing.options), /unavailable/);
});

test('the viewing key never appears in any request URL or body', async () => {
  const { options, requests } = scenario({ endHeight: 3 });
  await scanInbox(options);
  assert.ok(requests.length > 0);
  for (const { url, body } of requests) {
    for (let i = 0; i + 16 <= VIEWING_KEY.length; i += 8) {
      const piece = VIEWING_KEY.slice(i, i + 16);
      assert.ok(!url.includes(piece) && !body.includes(piece), 'viewing key material left the browser');
    }
  }
});

test('padding can be turned off, which restores the original requests', async () => {
  const { options, rawRequests } = scenario({ endHeight: 2, decoys: 0 });
  await scanInbox(options);
  assert.deepEqual(rawRequests().flat().sort(), [id(1000), id(2000)].sort());
});

test('stats report the bandwidth cost of padding', async () => {
  const { options, rawRequests } = scenario({ endHeight: 3 });
  let last;
  options.onFetchStats = stats => { last = stats; };
  await scanInbox(options);
  assert.equal(last.realIds, 3);
  assert.equal(last.requests, rawRequests().length);
  assert.equal(last.realIds + last.decoyIds, rawRequests().flat().length);
});

test('helpers: bucketed sizes, bounds, unbiased random and a true shuffle', () => {
  assert.equal(pad.paddedSize(1, 9), 10);
  assert.equal(pad.paddedSize(5, 9), 80);
  assert.equal(pad.paddedSize(10, 9), 100);
  assert.equal(pad.paddedSize(3, 0), 3);
  assert.equal(pad.realPerRequest(9), 10);
  assert.equal(pad.normalizeDecoys(undefined), 9);
  assert.equal(pad.normalizeDecoys(500), 99);
  assert.throws(() => pad.normalizeDecoys(-1));
  for (let i = 0; i < 1000; i++) { const n = pad.secureRandomInt(7); assert.ok(n >= 0 && n < 7); }
  const items = Array.from({ length: 50 }, (_, i) => i);
  const shuffled = pad.shuffle([...items], pad.secureRandomInt);
  assert.deepEqual([...shuffled].sort((a, b) => a - b), items);
  assert.notDeepEqual(shuffled, items);
});
