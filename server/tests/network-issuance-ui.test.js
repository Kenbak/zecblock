const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function load(file, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, require: name => dependencies[name] ?? require(name) });
  return exports;
}

const cards = load('components/ui/Card.tsx');
const sectionIcons = load('components/icons/home-section.tsx');
const { HalvingPanel } = load('components/network/HalvingPanel.tsx', {
  '@/components/ui/Card': cards,
  '@/components/icons/home-section': sectionIcons,
  '@/lib/format-numbers': load('lib/format-numbers.ts'),
});
const unavailable = {
  halvingStatus: 'unavailable', halvingBlock: null, blocksRemaining: null,
  eraProgress: null, currentSubsidy: 1.5625, nextSubsidy: null,
  minerReward: null, nextMinerReward: null, estimatedDate: null, estimatedSeconds: null,
};

test('server-rendered halving panel explains unknown schedules without guessed progress', () => {
  const html = renderToStaticMarkup(React.createElement(HalvingPanel, { halving: unavailable }));
  assert.match(html, /next halving cannot currently be determined/);
  assert.doesNotMatch(html, /Current block subsidy|Next block subsidy/);
  assert.doesNotMatch(html, /Current era progress|NaN|Invalid Date/);
});

test('halving copy names the target-time basis for the date and era progress', () => {
  const html = renderToStaticMarkup(React.createElement(HalvingPanel, { halving: { ...unavailable, halvingStatus: 'available',
    halvingBlock: 6132390, blocksRemaining: 2542945, eraProgress: 49.5, estimatedSeconds: 63573625, estimatedDate: '2028-11-24T10:20:25.000Z' } }));
  assert.match(html, /Nov 24, 2028/);
  // Since NU7 the era is measured in target time; a block count would read very differently.
  assert.match(html, /Date and era progress use target block time, not block count/);
  assert.doesNotMatch(html, /recent block timing/);
});

test('issuance copy describes the scheduled daily estimate and keeps missing allocations unavailable', () => {
  const { MiningIssuance } = load('components/network/MiningIssuance.tsx', {
    '@/components/ui/Card': cards,
    '@/components/ui/Skeleton': { Skeleton: () => null },
    '@/components/ui/SectionHeader': { SectionHeader: () => null },
    '@/components/icons/home-section': sectionIcons,
    './HalvingPanel': { HalvingPanel },
    './SupplyIssuanceChart': { SupplyIssuanceChart: () => null },
    '@/lib/config': { CURRENCY: 'TAZ' },
    '@/hooks/useApiQuery': { useApiQuery: path => ({ data: path.endsWith('/halving')
      ? unavailable : { dailyEmissionEstimate: null }, loading: false, error: null }) },
  });
  const html = renderToStaticMarkup(React.createElement(MiningIssuance));

  assert.match(html, /1\.5625/);
  assert.match(html, /After halving/);
  assert.match(html, /TAZ \/ block/);
  assert.doesNotMatch(html, /1,152|0 ZEC|NaN/);
});

function renderIssuance(halving) {
  const { MiningIssuance } = load('components/network/MiningIssuance.tsx', {
    '@/components/ui/Card': cards,
    '@/components/ui/Skeleton': { Skeleton: () => null },
    '@/components/ui/SectionHeader': { SectionHeader: () => null },
    '@/components/icons/home-section': sectionIcons,
    './HalvingPanel': { HalvingPanel: () => null },
    './SupplyIssuanceChart': { SupplyIssuanceChart: () => null },
    '@/lib/config': { CURRENCY: 'ZEC' },
    '@/hooks/useApiQuery': { useApiQuery: path => ({ data: path.endsWith('/halving') ? halving : null, loading: false, error: null }) },
  });
  return renderToStaticMarkup(React.createElement(MiningIssuance));
}

// Mainnet node values at 3,684,999 (before NU8) and 3,685,000 (NU8, ZIP 1018).
const mainnetIssuance = { ...unavailable, halvingStatus: 'available', halvingBlock: 6132390, currentSubsidy: 0.52083333,
  nextSubsidy: 0.26041666, minerReward: 0.41666668, nextMinerReward: 0.26041666, nextFundingStreams: 0, nextLockbox: 0,
  nextDeferredLockbox: 0, nextFdldfLockbox: 0 };

test('issuance shows the FDLDF lockbox only once the node pays into it', () => {
  const before = renderIssuance({ ...mainnetIssuance, fundingStreams: 0.04166666, lockbox: 0.06249999, deferredLockbox: 0.06249999, fdldfLockbox: 0 });
  assert.match(before, /Funding streams/);
  assert.match(before, /Dev fund lockbox/);
  assert.doesNotMatch(before, /FDLDF|ZIP 1018/);

  const after = renderIssuance({ ...mainnetIssuance, fundingStreams: 0, lockbox: 0.10416665, deferredLockbox: 0.06249999, fdldfLockbox: 0.04166666 });
  assert.doesNotMatch(after, /Funding streams/);
  assert.match(after, /FDLDF lockbox<\/th><td[^>]*>0\.04166666<\/td><td[^>]*>0<\/td>/);
  assert.match(after, /Dev fund lockbox<\/th><td[^>]*>0\.06249999/);
  assert.match(after, /href="https:\/\/zips\.z\.cash\/zip-1018"/);
});

test('an unsplit lockbox total is shown as one row with the split unavailable, never zero', () => {
  const html = renderIssuance({ ...mainnetIssuance, fundingStreams: 0, lockbox: 0.10416665, deferredLockbox: null, fdldfLockbox: null });
  assert.match(html, /Lockboxes<\/th><td[^>]*>0\.10416665<\/td><td[^>]*>—<\/td>/);
  assert.doesNotMatch(html, /FDLDF lockbox|Dev fund lockbox/);
});

function renderAccounting(active, nsmBalanceZat) {
  const { NetworkAccounting } = load('components/network/NetworkAccounting.tsx', {
    'next/link': { default: ({ children, ...props }) => React.createElement('a', props, children) },
    '@/components/ui/Card': cards,
    '@/components/ui/SectionHeader': { SectionHeader: () => null },
    '@/components/charts/ChartTooltip': { ChartTooltip: () => null },
    '@/contexts/ThemeContext': { useTheme: () => ({ theme: 'dark' }) },
    '@/lib/chart-theme': { getChartColors: () => ({}) },
    '@/lib/config': { NETWORK: 'mainnet', CURRENCY: 'ZEC' },
    '@/lib/use-url-state': { useUrlState: (key, fallback) => React.useState(fallback) },
    '@/components/ui/PeriodPillTags': load('components/ui/PeriodPillTags.tsx'),
    '@/components/charts/PanelShareControl': { PanelShareControl: () => null },
    '@/components/ChartWatermark': { ChartWatermark: () => null },
    '@/lib/accounting-csv': { accountingCsv: () => null },
    '@/hooks/useApiQuery': { useApiQuery: path => path.endsWith('/history') ? { data: null } : { data: {
      success: true, schedule: { network: 'main', nu7Height: active ? 3497350 : null },
      nodeHeight: 3497353, nsmBalanceZat,
      block: { height: 3497353, feesPaidZat: '362088', feesToNsmZat: '217252',
        minerFeeAllocationZat: '144836', minerSubsidyZat: '125000000',
        minerReceiptsZat: '125144836', reissuanceZat: null },
    }, loading: false, error: null } },
  });
  return renderToStaticMarkup(React.createElement(NetworkAccounting));
}

test('pre-NU7 overview explains the mechanism without displaying zero-valued observations', () => {
  const html = renderAccounting(false, '0');
  assert.match(html, /id="nu7-accounting"/);
  assert.match(html, /Mechanism overview/);
  assert.match(html, /live activation status is unavailable/);
  assert.doesNotMatch(html, /0\.00000000 ZEC|Minimum removal since NU7|Reserve growth since NU7|Accounting history/);
});

test('active accounting preserves exact signed reserve amounts without repeating issuance', () => {
  const html = renderAccounting(true, '-9223372036854775808');
  assert.match(html, /NSM reserve/);
  assert.match(html, /-92,233,720,368\.54775808 ZEC/);
  assert.match(html, /0\.00217252 ZEC/);
  assert.match(html, /1\.25144836 ZEC/);
  assert.doesNotMatch(html, /Miner subsidy allocation|Current block subsidy|Next block subsidy|Separate reissuance amount|<dt[^>]*>Reissuance/);
  assert.match(html, /<details/);
  assert.match(html, /current node reserve can be newer than the history/);
  assert.match(renderAccounting(true, null), /NSM reserve<\/dt><dd[^>]*>Unavailable/);
});
