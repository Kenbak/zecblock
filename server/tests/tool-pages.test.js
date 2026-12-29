const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, imports = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(module, module.exports, name => imports[name] ?? require(name));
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

test('ZEC distinguishes thousands groups from a single decimal comma', () => {
  const { parseZec } = load('lib/exact-zec.ts');
  for (const [text, expected] of [
    ['1,234', 123400000000n], ['1,234.5', 123450000000n], ['1,234,567', 123456700000000n],
    ['1,5', 150000000n], ['0,00000001', 1n], ['1234,567', 123456700000n], [',5', 50000000n],
    ['0,123', 12300000n], ['00,123', 12300000n], [' 5. ', 500000000n], ['.5', 50000000n],
    ['1,2,3', null], ['1,23.4', null], ['1.234,5', null], ['1,234,56', null], ['1,234.5,678', null], ['1,000000001', null],
    [',', null], ['1,', 100000000n], ['1,234,', null],
  ]) assert.equal(parseZec(text), expected, text);
});

test('zatoshis accept whole digits and grouped thousands only', () => {
  const { parseZatoshi } = load('lib/exact-zec.ts');
  assert.equal(parseZatoshi(' 0015 '), 15n);
  assert.equal(parseZatoshi('1,234,567'), 1234567n);
  for (const text of ['1,5', '1,', '1,2,3', '0,123', '1.5']) assert.equal(parseZatoshi(text), null, text);
});

function renderTool(file, states, { react, ...imports } = {}) {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { default: Page } = load(file, {
    react: { ...React, useState: initial => [states.length ? states.shift() : initial, () => {}], ...react },
    '@/lib/exact-zec': load('lib/exact-zec.ts'),
    '@/lib/api-config': { getApiUrl: () => '' }, '@/lib/api-client': load('lib/api-client.ts'),
    '@/components/ui/Card': { Card: 'section', CardHeader: 'header', CardBody: 'div' },
    '@/components/ui/Badge': { Badge: 'span' },
    'next/link': { default: 'a' },
    ...imports,
  });
  return renderToStaticMarkup(React.createElement(Page));
}

test('unit converter disables copying a fractional zatoshi without changing the input', () => {
  const html = renderTool('app/tools/unit-converter/UnitConverterClient.tsx', ['', '1,5']);
  assert.match(html, /value="1,5"/);
  assert.match(html, /role="alert"/);
  assert.match(html, /<button[^>]*disabled[^>]*aria-label="Copy zatoshi value"/);
});

test('Blend Check shows the interpreted amount alongside the original input', () => {
  const html = renderTool('app/tools/blend-check/page.tsx', ['1,5']);
  assert.match(html, /value="1,5"/);
  assert.match(html, /1\.5 ZEC/);
  assert.doesNotMatch(html, /role="alert"/);
  assert.match(renderTool('app/tools/blend-check/page.tsx', ['1.234,5']), /role="alert"/);
});

test('Blend Check accepts 21 million ZEC and rejects one zatoshi more before scheduling a check', t => {
  const timer = t.mock.method(global, 'setTimeout', () => {});
  const render = amount => renderTool('app/tools/blend-check/page.tsx', [amount], {
    react: { useEffect: effect => { effect(); } },
  });
  assert.doesNotMatch(render('21000000'), /role="alert"/);
  assert.equal(timer.mock.callCount(), 1);
  assert.match(render('21,000,000.00000001'), /role="alert"[^>]*>[^<]*21 million ZEC/);
  assert.equal(timer.mock.callCount(), 1);
});

test('Blend Check shows a 400 detail and keeps server failures generic', async t => {
  const timer = t.mock.method(global, 'setTimeout', () => {});
  const fetch = t.mock.method(global, 'fetch');
  t.mock.method(console, 'error', () => {});
  for (const status of [400, 503]) {
    const messages = [];
    fetch.mock.mockImplementation(async () => Response.json({ detail: 'Check the amount.' }, { status }));
    renderTool('app/tools/blend-check/page.tsx', [], {
      react: {
        useState: initial => [initial === '' ? '1' : initial, value => messages.push(value)],
        useEffect: effect => { effect(); },
      },
    });
    await timer.mock.calls.at(-1).arguments[0]();
    assert.ok(messages.includes(status === 400 ? 'Check the amount.' : 'Failed to check amount'));
  }
});

test('anchor search labels both chains by pool, shortened address or Unknown', () => {
  const blocks = [
    { minerPool: 'Pool A', minerAddress: 't1Other' },
    { minerPool: null, minerAddress: 't1abcdefghijklmno' },
    { minerPool: null, minerAddress: null },
  ].map((miner, height) => ({ ...miner, height, hash: String(height), matchedField: 'orchard', timestamp: 1700000000 }));
  const result = { root: 'a'.repeat(64), found: true, canonical: blocks, orphaned: blocks };
  const html = renderTool('app/tools/anchor-search/AnchorSearchClient.tsx', [result.root, false, result]);
  assert.doesNotMatch(html, /undefined|t1Other/);
  assert.equal(html.match(/Pool A/g)?.length, 2);
  assert.equal(html.match(/t1abcdefghij\.\.\./g)?.length, 2);
  assert.equal(html.match(/Unknown/g)?.length, 2);
});

test('anchor search marks capped lists on either chain and counts shorter lists', () => {
  const blocks = Array.from({ length: 10 }, (_, height) => ({ height, hash: String(height), timestamp: 1700000000 }));
  const search = (canonical, orphaned) => renderTool('app/tools/anchor-search/AnchorSearchClient.tsx',
    ['', false, { found: true, canonical, orphaned }]);
  assert.equal(search(blocks, blocks).match(/newest 10 blocks/g)?.length, 2);
  const short = search(blocks.slice(0, 1), blocks.slice(0, 9));
  assert.match(short, /\(1 block\)/);
  assert.match(short, /\(9 blocks\)/);
  assert.doesNotMatch(short, /newest/);
});

test('broadcast counts and submits only the hex digits of a wrapped transaction', async t => {
  const runtime = require('react/jsx-runtime');
  const confirm = global.confirm;
  const post = t.mock.method(global, 'fetch', async () => Response.json({
    data: { txid: 'a'.repeat(64) }, meta: { requestId: 'test', network: 'mainnet' },
  }));
  let submit;
  const render = result => renderTool('app/tools/broadcast/BroadcastClient.tsx', [' AB\ncd \t12\r\n34 ', result], {
    './outcome': load('app/tools/broadcast/outcome.ts'),
    '@/components/ui/SectionHeader': { PageHeader: () => null },
    '@/components/Tooltip': { Tooltip: () => null },
    'react/jsx-runtime': { ...runtime, jsx(type, props, key) {
      if (type === 'button' && props.children === 'Broadcast Transaction') submit = props.onClick;
      return runtime.jsx(type, props, key);
    } },
  });
  try {
    global.confirm = () => true;
    render(null);
    await submit();
    assert.equal(post.mock.callCount(), 1);
    assert.deepEqual(JSON.parse(post.mock.calls[0].arguments[1].body), { rawTx: 'ABcd1234' });
    assert.match(render({ outcome: 'sent', txid: 'a'.repeat(64) }), /4 bytes /);
  } finally {
    if (confirm === undefined) delete global.confirm;
    else global.confirm = confirm;
  }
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
