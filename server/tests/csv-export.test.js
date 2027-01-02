const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const csv = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../../lib/csv.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: csv, BigInt });

test('CSV cells neutralize spreadsheet formulas but keep numbers', () => {
  assert.equal(csv.csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csv.csvCell('+cmd'), '"\'+cmd"');
  assert.equal(csv.csvCell('@SUM(A1)'), '"\'@SUM(A1)"');
  assert.equal(csv.csvCell('-0.81090248'), '"-0.81090248"');
  assert.equal(csv.csvCell('1e-8'), '"1e-8"');
  assert.equal(csv.csvCell(null), '""');
  assert.equal(csv.toCsv(['a', 'b'], [['1', 'x,y']]), '"a","b"\r\n"1","x,y"\r\n');
});

test('zatoshi strings convert to exact decimal ZEC', () => {
  assert.equal(csv.zatToZecString('43892090013445'), '438920.90013445');
  assert.equal(csv.zatToZecString('100000000'), '1');
  assert.equal(csv.zatToZecString('1'), '0.00000001');
  assert.equal(csv.zatToZecString('-81090248'), '-0.81090248');
  assert.equal(csv.zatToZecString('2100000000000000'), '21000000');
});

function load(name, imports = {}) {
  const file = name.startsWith('app/') ? name : 'lib/' + name + '.ts';
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', code)(key => key.startsWith('react/') ? require(key) : imports[key], exports);
  return exports;
}

const blockDir = 'app/block/[height]/components/';
const numbers = load('format-numbers');
const summary = load(blockDir + 'transaction-summary.ts');
const blockImports = { '@/lib/format-numbers': numbers, './transaction-summary': summary };
const { transformExpressBlockData } = load(blockDir + 'transformBlockData.ts', { '@/lib/format-numbers': numbers });

function exportProps(file, component, props, imports = {}) {
  let button;
  const { [component]: Header } = load(file, {
    '@/components/ExportButton': { ExportButton: props => { button = props; return null; } },
    '@/components/ui/Badge': { Badge: () => null, StatusBadge: () => null },
    '@/components/ui/TxTypeBadge': {},
    '@/components/icons/common': { NetworkIcon: () => null },
    '@/components/icons/post-quantum-flow': {},
    '@/lib/network': { getNetworkLabel: () => 'Mainnet' },
    '@/lib/config': { isCrosslink: false },
    'next/link': {}, 'next/navigation': { useRouter: () => ({}) }, react: React,
    ...imports,
  });
  renderToStaticMarkup(React.createElement(Header, props));
  return button;
}

function blockExport(transactions, config = {}) {
  const data = transformExpressBlockData({ height: 3733700, transactions });
  const button = exportProps(blockDir + 'BlockPageHeader.tsx', 'BlockPageHeader', { data }, { ...blockImports, ...config });
  return {
    data,
    json: JSON.parse(JSON.stringify(button.data)).transactions,
    csv: csv.toCsv(button.csvHeaders, button.csvData.map(button.csvMapper)).trimEnd().split('\r\n'),
  };
}

test('block 3733700 exports the public deposit and leaves the private amount hidden', () => {
  const deposit = 'cde028157c1f015608884025b06335fb5fd7b50aa5b3a597a31d544ccc5fced8';
  const hidden = '9e1122d993172a512c45c5291c5dca0b12f115a0a74b30d9574b5560c04909b7';
  const { data, json, csv } = blockExport([
    { txid: deposit, is_coinbase: false, inputs: [{}], ironwood_actions: 2, value_balance_ironwood: '-30203178' },
    { txid: hidden, is_coinbase: false, ironwood_actions: 2, value_balance_ironwood: '2000' },
  ]);
  let columns;
  const { BlockTransactionsSection } = load(blockDir + 'BlockTransactionsSection.tsx', {
    ...blockImports, react: React, '@/lib/config': { CURRENCY: 'ZEC' },
    '@/components/ui': {
      Badge: () => null, RedactedAmount: () => 'hidden',
      DataTable: props => { columns = props.columns; return null; },
    },
    '@/components/icons/post-quantum-flow': {}, '@/lib/zcash': {}, '@/components/StakingActionBadge': {},
  });
  renderToStaticMarkup(React.createElement(BlockTransactionsSection, { data }));
  const cells = data.transactions.map(tx => ['ins', 'outs', 'value'].map(id =>
    renderToStaticMarkup(columns.find(c => c.id === id).cell(tx)).split(/[<>]/).filter((_, i) => i % 2 === 0).join('')));
  assert.deepEqual(cells, [['3', '2', '0.3020'], ['2', '2', 'hidden']]);
  assert.deepEqual(csv, [
    '"TXID","Type","Inputs","Outputs","Amount (ZEC)","Shielded inputs","Shielded outputs"',
    `"${deposit}","Shielded","1","0","0.30203178","2","2"`,
    `"${hidden}","Shielded","0","0","","2","2"`,
  ]);
  assert.deepEqual(json, [
    { txid: deposit, type: 'shielded', inputs: 1, outputs: 0, amount: 0.30203178, shieldedInputs: 2, shieldedOutputs: 2 },
    { txid: hidden, type: 'shielded', inputs: 0, outputs: 0, amount: null, shieldedInputs: 2, shieldedOutputs: 2 },
  ]);
});

test('block exports count coinbase inputs as zero and preserve transparent and shielded outputs', () => {
  const { json, csv } = blockExport([
    { txid: 'reward', is_coinbase: true, ironwood_actions: 2, value_balance_ironwood: -100000000 },
    { txid: 'zero', is_coinbase: true },
    { txid: 'public', is_coinbase: false, inputs: [{}], outputs: [{ value: 10000000 }, { value: 20000000 }] },
    { txid: 'migration', is_coinbase: false, orchard_actions: 2, ironwood_actions: 1,
      value_balance_orchard: 100010000, value_balance_ironwood: -100000000 },
    { txid: 'deshield', is_coinbase: false, sapling_spend_count: 2, sapling_output_count: 1,
      value_balance_sapling: 10001, outputs: [{ value: 1 }] },
    { txid: 'mixed', is_coinbase: false, inputs: [{}], outputs: [{ value: '1700000000000000' }],
      sapling_output_count: 1, value_balance_sapling: -1 },
  ]);
  assert.deepEqual(csv.slice(1), [
    '"reward","Coinbase","0","0","1.00000000","0","2"',
    '"zero","Coinbase","0","0","0.00000000","0","0"',
    '"public","Regular","1","2","0.30000000","0","0"',
    '"migration","Shielded","0","0","1.00000000","3","3"',
    '"deshield","Shielded","0","1","0.00000001","2","1"',
    '"mixed","Shielded","1","1","17000000.00000001","0","1"',
  ]);
  assert.deepEqual(json.map(tx => [tx.inputs, tx.outputs, tx.amount, tx.shieldedInputs, tx.shieldedOutputs]), [
    [0, 0, 1, 0, 2], [0, 0, 0, 0, 0], [1, 2, 0.3, 0, 0], [0, 0, 1, 3, 3],
    [0, 1, 0.00000001, 2, 1], [1, 1, 17000000.00000001, 0, 1],
  ]);
});

test('Crosslink keeps its currency header and orphan blocks have no export', () => {
  const { csv } = blockExport([], { '@/lib/config': { isCrosslink: true, CURRENCY: 'CTAZ' } });
  assert.match(csv[0], /"Amount \(CTAZ\)"/);
  const data = transformExpressBlockData({ height: 1, isOrphaned: true });
  assert.equal(exportProps(blockDir + 'BlockPageHeader.tsx', 'BlockPageHeader', { data }, blockImports), undefined);
});

test('block exports mark Sprout as shielded and read an unusable output value as zero', () => {
  const { csv } = blockExport([
    { txid: 'sprout', is_coinbase: false, has_sprout: true },
    { txid: 'deposit', is_coinbase: false, has_sprout: true, inputs: [{}], total_input: '1000020000', total_output: '0', fee: '10000' },
    { txid: 'migration', is_coinbase: false, has_sprout: true, sapling_output_count: 1, value_balance_sapling: '-90000', total_input: '0', total_output: '0', fee: '10000' },
    { txid: 'blank', is_coinbase: false, inputs: [{}], outputs: [{ value: '' }, { value: '5' }] },
  ]);
  assert.deepEqual(csv.slice(1), ['"sprout","Shielded","0","0","","0","0"',
    '"deposit","Shielded","1","0","10.00010000","0","0"', '"migration","Shielded","0","0","0.00090000","0","1"', '"blank","Regular","1","2","0.00000005","0","0"']);
});

test('transaction JSON preserves shielded fields, including unknown and zero values', () => {
  const dir = 'app/tx/[txid]/components/';
  for (const fields of [
    { ironwoodActions: 2, valueBalanceIronwoodZat: '-30203178', hasShieldedData: true },
    { orchardActions: 2, ironwoodActions: 0, valueBalanceOrchardZat: '10000', valueBalanceSaplingZat: '0', valueBalanceSproutZat: '0', hasShieldedData: true },
    { ironwoodActions: 0, valueBalanceIronwoodZat: '0', hasShieldedData: false },
    { ironwoodActions: null, valueBalanceIronwoodZat: null, valueBalanceSproutZat: null, hasShieldedData: false },
  ]) {
    const data = { txid: 'tx', inputs: [], outputs: [], ...(fields.ironwoodActions === null ? {} : fields) };
    const button = exportProps(dir + 'TxHeaderBadges.tsx', 'TxHeaderBadges', {
      data, classification: { allBridges: [], hasShielded: fields.hasShieldedData },
    }, { './zip233': load(dir + 'zip233.ts') });
    const json = JSON.parse(JSON.stringify(button.data));
    for (const [key, value] of Object.entries(fields)) assert.equal(json[key], value);
  }
});
const { exportAddressHistory, partialNotice } = load('address-history-export', {
  './csv': csv, './api-client': load('api-client'), './format-numbers': load('format-numbers'),
});
const day = '2026-01-05';
const midnight = Date.parse(day) / 1000;
const tx = (id, seconds = 0, netChange = 1) => ({
  txid: String(id), blockTime: String(midnight + seconds), netChange, blockHeight: 500,
});
const ok = data => Response.json({ data, meta: { requestId: 'fixture', network: 'mainnet' } });
function page(transactions, total = transactions.length, nextCursor = null, balanceZat) {
  return ok({ balanceZat, transactions, pagination: { total, hasNext: !!nextCursor, nextCursor, snapshotHeight: 999 } });
}
function run(fetch, options = {}) {
  return exportAddressHistory({
    address: 't1example', currency: 'ZEC', apiUrl: '', signal: new AbortController().signal,
    fetch, now: () => Date.parse('2026-01-06'), sleep: async () => {}, progress: () => {}, ...options,
  });
}

function balances(result) {
  return result.csv.trimEnd().split('\r\n').slice(1).map(line => line.split(',')[7]);
}

test('balances follow chain order across pages, including spends, zero changes and a zero balance', async () => {
  let calls = 0;
  const result = await run(async () => ++calls === 1
    ? page([tx(0, 0, '-100'), tx(1, 0, 0), ...Array.from({ length: 98 }, (_, i) => tx(i + 2))], 101, 'older', '0')
    : page([tx(100, 0, 2)], 101, null, '0'), { currency: 'TAZ' });
  assert.equal(calls, 2);
  assert.match(result.csv, /"Transaction ID","Balance after \(TAZ\)"\r\n/);
  assert.equal(result.balancesUnavailable, false);
  assert.deepEqual(balances(result).slice(0, 3), ['"0"', '"0.000001"', '"0.000001"']);
  assert.deepEqual(balances(result).slice(-2), ['"0.00000003"', '"0.00000002"']);
});

test('To rolls back newer transactions to the year-end balance in exact zatoshis', async () => {
  const result = await run(async url => url.includes('valuation') ? ok({ points: [] }) : page([
    tx(1, 0, '-9007199254740991'), tx(2, -4 * 86400 - 1, '2'), tx(3, -5 * 86400, 9007199254740991),
  ], 3, null, '2'), { to: '2025-12-31' });
  assert.match(result.csv, /"Transaction ID","Balance after \(ZEC\)"\r\n/);
  assert.deepEqual(balances(result), ['"90071992.54740993"', '"90071992.54740991"']);
});

test('missing or invalid balances leave every balance blank', async () => {
  for (const balance of [undefined, null, 2, '-1', '2.0', '2e0', ' 2', '']) {
    const result = await run(async () => page([tx(1), tx(2)], 2, null, balance), { currency: 'TAZ' });
    assert.equal(result.balancesUnavailable, true);
    assert.deepEqual(balances(result), ['""', '""']);
  }
});

test('a negative intermediate balance or nonzero opening balance clears the whole column', async () => {
  for (const transactions of [
    [tx(1), tx(2)], // One zatoshi left before the first receipt.
    [tx(1, 0, 4), tx(2, 0, -2), tx(3)], // Ends at zero but passes through -1.
  ]) {
    const result = await run(async () => page(transactions, transactions.length, null, '3'), { currency: 'TAZ' });
    assert.equal(result.balancesUnavailable, true);
    assert.ok(balances(result).every(cell => cell === '""'));
  }
});

test('a changed or missing balance on the second page clears the first page too', async () => {
  for (const balance of ['102', undefined]) {
    let calls = 0;
    const result = await run(async () => ++calls === 1
      ? page(Array.from({ length: 100 }, (_, i) => tx(i)), 101, 'next', '101')
      : page([tx(100)], 101, null, balance), { currency: 'TAZ' });
    assert.equal(result.count, 101);
    assert.equal(result.balancesUnavailable, true);
    assert.ok(balances(result).every(cell => cell === '""'));
  }
});

test('a From date reads on to the first transaction to check the balances, and blanks them when they do not add up', async () => {
  for (const [balance, unavailable, first] of [['150', false, '"0.0000015"'], ['151', true, '""'], ['149', true, '""']]) {
    let calls = 0;
    const result = await run(async () => ++calls === 1
      ? page(Array.from({ length: 100 }, (_, i) => tx(i, i ? -5 * 3600 : 0)), 150, 'older', balance)
      : page(Array.from({ length: 50 }, (_, i) => tx(100 + i, -86400)), 150, null, balance), { from: day, currency: 'TAZ' });
    assert.equal(calls, 2);
    assert.equal(result.count, 1);
    assert.equal(result.balancesUnavailable, unavailable);
    assert.deepEqual(balances(result), [first]);
  }
});

test('history follows opaque cursors serially and includes both UTC boundaries, stopping below From', async () => {
  const calls = [], waits = [], progress = [];
  const result = await run(async url => {
    calls.push(url);
    if (calls.length === 1) return page(Array.from({ length: 100 }, (_, i) => tx(i, 86400)), 300, 'abc+d=');
    if (calls.length === 2) return page([
      tx(100, 86399, '2100000000000000'), tx(101, 0, -1), tx(102, 0, 0),
      ...Array.from({ length: 97 }, (_, i) => tx(103 + i, -4 * 3600)),
    ], 300, 'older');
    return ok({ points: [{ date: day, priceUsd: 12.34 }] });
  }, { from: day, to: day, progress: (...args) => progress.push(args), sleep: async ms => waits.push(ms) });
  assert.deepEqual(calls, ['/v1/addresses/t1example?limit=100', '/v1/addresses/t1example?limit=100&page=2&cursor=abc%2Bd%3D',
    '/v1/valuation/history?period=30d']);
  assert.deepEqual(waits, [700, 700]);
  assert.deepEqual(progress, [[100, 300], [200, 300]]);
  assert.equal(result.count, 3);
  assert.equal(result.balancesUnavailable, true);
  assert.match(result.csv, /2026-01-05T23:59:59Z","received","21000000","12.34"/);
  assert.match(result.csv, /2026-01-05T00:00:00Z","sent","-0.00000001","12.34"/);
  assert.match(result.csv, /"sent","0","12.34"/);
  assert.equal(result.partial, false);
});

test('a block time slightly out of order at the From boundary does not end the export early', async () => {
  let calls = 0;
  const result = await run(async () => ++calls === 1
    ? page(Array.from({ length: 100 }, (_, i) => tx(i, i ? 60 : -30)), 101, 'older', '101')
    : page([tx(100, 30)], 101, null, '101'), { from: day, currency: 'TAZ' });
  assert.equal(calls, 2);
  assert.equal(result.count, 100);
  assert.equal(balances(result)[0], '"0.000001"');
});

test('newly mined coins are labelled coinbase, other shielded counterparties shielded', async () => {
  const result = await run(async () => page([
    { ...tx(1), txIndex: 0, hasOrchard: true }, { ...tx(2), txIndex: 3, hasOrchard: true },
    { ...tx(3), txIndex: 4, counterparty: 't1other' },
  ]), { currency: 'TAZ' });
  assert.deepEqual(result.csv.trim().split('\r\n').slice(1).map(line => line.split(',')[4]),
    ['"coinbase"', '"shielded"', '"t1other"']);
});

test('the price period always reaches past the oldest day', async () => {
  for (const [age, period] of [[29, '30d'], [30, '90d'], [90, '180d'], [730, 'all']]) {
    const calls = [];
    await run(async url => {
      calls.push(url);
      return url.includes('valuation') ? ok({ points: [] }) : page([tx(1, (1 - age) * 86400)]);
    });
    assert.match(calls[1], new RegExp(`period=${period}$`));
  }
});

test('10,000 rows read marks a truncated file even when all rows are outside the requested dates', async () => {
  for (const [total, to] of [[10000, ''], [10001, ''], [10001, '2025-01-01']]) {
    let calls = 0;
    const result = await run(async () => {
      const start = calls++ * 100;
      return page(Array.from({ length: 100 }, (_, i) => tx(start + i)), total, start + 100 < total ? 'next' : null, String(total));
    }, { to, currency: 'TAZ' });
    assert.equal(calls, 100);
    assert.match(result.csv, /Amount \(TAZ\)/);
    assert.equal(result.partial, total > 10000);
    assert.equal(result.balancesUnavailable, total > 10000);
    assert.equal(result.count, to ? 0 : 10000);
    if (!to) assert.equal(balances(result)[9999], total === 10000 ? '"0.00000001"' : '""');
    if (result.partial) {
      assert.match(result.filename, /-partial\.csv$/);
      assert.equal(result.csv.trimEnd().split('\r\n').at(-1), `"${partialNotice}","","","","","","",""`);
    } else {
      assert.equal(result.filename, 'address-t1example-history.csv');
    }
  }
});

test('rate limits, network errors and 5xx retry the same request with bounded waits', async () => {
  for (const [retry, expected] of [['3', 3000], ['600', 60000]]) {
    const waits = [], calls = [];
    await run(async url => {
      calls.push(url);
      if (calls.length === 1) return new Response(null, { status: 429, headers: { 'Retry-After': retry } });
      if (calls.length === 2) throw new TypeError('offline');
      return page([tx(1)]);
    }, { sleep: async ms => waits.push(ms), currency: 'TAZ' });
    assert.deepEqual(waits, [expected, 700]);
    assert.equal(new Set(calls).size, 1);
  }
  let attempts = 0;
  await assert.rejects(run(async () => {
    if (!attempts++) return page(Array.from({ length: 100 }, (_, i) => tx(i)), 101, 'next');
    return new Response(null, { status: 503 });
  }), /Retries exhausted/);
  assert.equal(attempts, 4);
});

test('abort cancels waiting and cannot turn an aborted price request into a download', async () => {
  for (const duringPrice of [true, false]) {
    const controller = new AbortController();
    await assert.rejects(run(async (url, { signal }) => {
      assert.equal(signal, controller.signal);
      if (!duringPrice) return new Response(null, { status: 429 });
      if (url.includes('valuation')) controller.abort();
      return page([tx(1)]);
    }, { signal: controller.signal, sleep: async () => { if (!duringPrice) controller.abort(); } }), { name: 'AbortError' });
  }
});

test('unsafe amounts, duplicates and missing continuation fail without a file', async () => {
  for (const invalid of [
    () => page([tx(1, 0, '9007199254740993')]), () => page([tx(1), tx(1)]), () => page([tx(1)], 101),
  ]) await assert.rejects(run(async () => invalid()));
});

test('today and gaps stay blank, testnet skips valuation, price failure preserves exact history', async () => {
  for (const currency of ['ZEC', 'TAZ']) {
    const calls = [];
    const result = await run(async url => {
      calls.push(url);
      if (url.includes('valuation')) return ok({ points: [{ date: day, priceUsd: 0 }, { date: '2026-01-06', priceUsd: 42 }] });
      return page([tx(1, 86400), tx(2), tx(3, -35 * 86400)]);
    }, { currency });
    assert.equal(calls.length, currency === 'ZEC' ? 2 : 1);
    if (currency === 'ZEC') assert.match(calls[1], /period=90d/);
    assert.equal(result.csv.match(/"0.00000001","",""/g).length, 3);
  }
  const result = await run(async url => url.includes('valuation') ? new Response(null, { status: 404 }) : page([tx(1)]));
  assert.equal(result.pricesUnavailable, true);
  assert.match(result.csv, /"0.00000001","",""/);
});

test('cursor expiry, snapshot changes and a missing cursor reject the whole export', async () => {
  for (const failure of ['expired', 'changed', 'absent']) {
    let calls = 0;
    await assert.rejects(run(async () => {
      if (!calls++) return page(Array.from({ length: 100 }, (_, i) => tx(i)), 101, failure === 'absent' ? null : 'next');
      if (failure === 'expired') return new Response(null, { status: 409 });
      return ok({ transactions: [tx(100)], pagination: {
        total: 101, hasNext: false,
        nextCursor: null, snapshotHeight: 123,
      } });
    }));
    assert.equal(calls, failure === 'absent' ? 1 : 2);
  }
});
