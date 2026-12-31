const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function load(file, imports = {}, fetch) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const result = {};
  new Function('exports', 'require', 'fetch', outputText)(result, name => imports[name] ?? (name.startsWith('@/') ? {} : require(name)), fetch);
  return result;
}

test('wait chart and fee comparison switch partitions together and accept older responses', () => {
  const { feeRows, feeEffect } = load('lib/confirmation-waits.ts');
  const fast = { waitSeconds: { p10: 2, median: 7, p90: 12 } };
  const slow = { waitSeconds: { p10: 20, median: 30, p90: 50 } };
  const totals = { byFeePerAction: { from400To4999PerAction: slow, atLeast5000PerAction: slow } };
  assert.equal(feeEffect(totals), 'none');
  assert.equal(feeRows(totals)[2][0], '5,000+ zat / action');
  totals.byFeePerActionZip2009 = { from400To999PerAction: slow, atLeast1000PerAction: fast };
  assert.equal(feeEffect(totals), 'faster');
  assert.deepEqual(feeRows(totals).slice(1, 3), [['400–999 zat / action', slow], ['1,000+ zat / action', fast]]);
  totals.byFeePerActionZip2009.atLeast1000PerAction = { waitSeconds: { median: null } };
  assert.equal(feeEffect(totals), null);
});

test('block fee cells show the exact amount even at the former two-action fee', () => {
  const { BlockTransactionsSection } = load('app/block/[height]/components/BlockTransactionsSection.tsx', {
    './transaction-summary': load('app/block/[height]/components/transaction-summary.ts', {
      '@/lib/format-numbers': load('lib/format-numbers.ts'),
    }),
    '@/lib/format-numbers': load('lib/format-numbers.ts'),
    '@/components/ui': {
      Badge: () => null,
      DataTable: ({ columns, rows }) => rows.map(row => React.createElement('div', { key: row.fee }, columns.find(c => c.id === 'fee').cell(row))),
    },
  });
  const transactions = [{ fee: '10000' }, { fee: '2000' }];
  const html = renderToStaticMarkup(React.createElement(BlockTransactionsSection, { data: { transactions } }));
  assert.match(html, />0\.0001</);
  assert.match(html, />0\.00002</);
  assert.doesNotMatch(html, /Standard/);
});

test('all-history migration requests avoid the year-long cached pre-fix chunk URL', async () => {
  const requests = [];
  const { loadAllScatter } = load('app/ironwood/compact-scatter.ts', {
    '@/lib/api-client': { readApiData: async res => res.body },
  }, async url => {
    requests.push(url);
    return { ok: true, body: { network: 'mainnet', version: 1, chunks: [{ start: 3590000 }], mutableTailStart: 3600000 } };
  });
  await loadAllScatter('', 'mainnet', new AbortController().signal);
  assert.ok(requests.includes('/v1/migration/scatter/compact?range=all&chunkStart=3590000'));
});
