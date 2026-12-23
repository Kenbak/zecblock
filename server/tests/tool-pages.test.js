const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  new Function('module', 'exports', code)(module, module.exports);
  return module.exports;
}

test('ZEC amounts keep every significant digit', () => {
  const { formatZecNumber, formatZatoshisAsZec, parseZec } = load('lib/exact-zec.ts');
  // /decrypt used to show 10, 100 and 120 ZEC as 1, 1 and 12.
  for (const [zec, text] of [[10, '10'], [100, '100'], [120, '120'], [1.2, '1.2'], [1e-8, '0.00000001'], [0, '0']])
    assert.equal(formatZecNumber(zec), text);
  // Blend Check used to round copied pieces to four decimals.
  assert.equal(parseZec(formatZecNumber(1)) + parseZec(formatZecNumber(2.417321)), parseZec('3.417321'));
  assert.equal(formatZatoshisAsZec(2100000000000001n), '21000000.00000001');
  assert.equal(parseZec('1,234.5'), 123450000000n);
  for (const bad of ['', '.', '1abc', '1.2.3', '1e309', '-1', '0.000000005']) assert.equal(parseZec(bad), null, bad);
});

test('broadcast calls only the node\'s own answer a rejection', () => {
  const { broadcastOutcome } = load('app/tools/broadcast/outcome.ts');
  assert.equal(broadcastOutcome(400), 'rejected');
  assert.equal(broadcastOutcome(409), 'already-sent');
  for (const status of [413, 429]) assert.equal(broadcastOutcome(status), 'not-sent');
  for (const status of [null, 200, 500, 502, 504]) assert.equal(broadcastOutcome(status), 'unknown');
});

test('broadcast route separates a node rejection from an unconfirmed submission', async () => {
  const express = require('express');
  const { deps } = require('../api/routes/transactions/_helpers');
  const app = express();
  app.use(express.json());
  app.use(require('../api/routes/transactions/tx-write'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const original = deps.callZebraRPC, log = console.error;
  console.error = () => {};
  const post = rawTx => fetch(`http://127.0.0.1:${server.address().port}/api/tx/broadcast`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rawTx }) }).then(res => res.status);
  try {
    deps.callZebraRPC = async () => { throw Object.assign(new Error('bad signature'), { nodeResponded: true, rpcCode: -25 }); };
    assert.equal(await post('abcd'), 400);
    deps.callZebraRPC = async () => { throw new Error('RPC timeout'); };
    assert.equal(await post('abcd'), 502);
    deps.callZebraRPC = async () => { throw Object.assign(new Error('transaction already exists in mempool'), { nodeResponded: true, rpcCode: -1 }); };
    assert.equal(await post('abcd'), 409);
    deps.callZebraRPC = async () => assert.fail('odd-length hex must not reach the node');
    assert.equal(await post('abc'), 400);
  } finally { deps.callZebraRPC = original; console.error = log; server.close(); }
});
