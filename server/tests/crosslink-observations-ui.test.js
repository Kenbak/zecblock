const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// The page reads the roster from the shared /v1/crosslink hook; the harness
// stands in for that hook so a test can set the latest poll result directly.
function pageHarness() {
  const states = [];
  const effects = [];
  const calls = { status: 0, queries: [] };
  let index = 0;
  let status = { data: null, loading: true, error: null };
  const source = fs.readFileSync(path.join(__dirname, '../../app/validators/page.tsx'), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const hookReact = {
    ...React,
    useState(initial) {
      const slot = index++;
      if (states.length <= slot) states[slot] = initial;
      return [states[slot], value => { states[slot] = typeof value === 'function' ? value(states[slot]) : value; }];
    },
    useEffect(effect) { effects.push(effect); },
  };
  const empty = () => null;
  const imports = {
    react: hookReact,
    'next/link': { __esModule: true, default: ({ children }) => children },
    '@/components/StakingDayBanner': { StakingDayBanner: empty },
    '@/components/CopyButton': { CopyButton: empty },
    '@/components/ui/HashLink': { HashLink: empty },
    '@/components/ui/SectionHeader': { PageHeader: ({ title }) => React.createElement('h1', null, title), SectionHeader: ({ label }) => React.createElement('h2', null, label) },
    '@/components/crosslink/FinalizerAddress': { FinalizerAddress: ({ address }) => address },
    '@/lib/finalizer-address': { finalizerAddressMap: () => new Map() },
    '@/lib/crosslink-participation': { participationByKey: () => ({}), PARTICIPATION_QUERY: { window: 500 }, PARTICIPATION_REFRESH_MS: 60000 },
    '@/lib/config': { CURRENCY: 'cTAZ' },
    '@/lib/utils': { displayPubkey: key => key },
    '@/lib/finalizer-labels': { getFinalizerLabel: () => null, finalizerAvatarStyle: () => ({}) },
    '@/hooks/useCrosslinkStatus': { useCrosslinkStatus: () => { calls.status += 1; return status; } },
    '@/hooks/useApiQuery': { useApiQuery: (url, params) => { calls.queries.push([url, params]); return { data: null, loading: false, error: null }; } },
  };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => imports[name] || require(name), module, module.exports);
  return {
    calls,
    render() { index = 0; effects.length = 0; calls.status = 0; calls.queries.length = 0; return renderToStaticMarkup(module.exports.default()); },
    /** The shared poll's latest result: data stays from the last success, error is the latest failure. */
    poll(next) { status = { loading: false, error: null, ...next }; },
    runObservationEffect: () => effects.at(-1)(),
  };
}

// A minimal document for the page's visibility listener.
function fakeDocument(t) {
  const listeners = new Map();
  const doc = {
    visibilityState: 'visible',
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    fire(type) { listeners.get(type)?.(); },
    has(type) { return listeners.has(type); },
  };
  const original = global.document;
  global.document = doc;
  t.after(() => { if (original === undefined) delete global.document; else global.document = original; });
  return doc;
}

test('the roster uses the shared /v1/crosslink poll and one batch participation request', () => {
  const page = pageHarness();
  page.render();
  assert.equal(page.calls.status, 1);
  assert.deepEqual(page.calls.queries.map(([url, params]) => [url, params]), [['/v1/crosslink/participation', { window: 500 }]]);
  const source = fs.readFileSync(path.join(__dirname, '../../app/validators/page.tsx'), 'utf8');
  assert.doesNotMatch(source, /fetch\(|setInterval\(/);
});

test('a successful native observation disappears after a failed refresh and old observations never render as live', () => {
  const page = pageHarness();
  page.render();
  let observedAt = new Date().toISOString();
  const roster = [{ identity: '01'.repeat(32), stake_zats: 10000000000, stake_zec: 100,
    votingEligible: true, connected: true, voted: true, last_connected_utc: Math.floor(Date.now() / 1000) }];
  const live = {
    roster, finalizerCount: 12, candidateCount: 25, totalStakeZec: 100,
    finalizedHeight: 52992, tipHeight: 53000,
    liveness: { available: true, observedAt, bftHeight: 12324, bftRound: 0,
      onlineCount: 8, onlineStakeZec: 80, onlinePercent: 80,
      connectedCount: 12, connectedStakeZec: 100, connectedPercent: 100 },
  };
  page.poll({ data: live });
  let html = page.render();
  assert.match(html, /Finalizer Observations/);
  assert.match(html, /Recent packets/);
  assert.match(html, /Packet observed/);
  assert.match(html, new RegExp(observedAt));

  // The shared hook keeps the last good payload; the page must not show it.
  page.poll({ data: live, error: 'HTTP 503' });
  html = page.render();
  assert.match(html, /Crosslink RPC unavailable/);
  assert.doesNotMatch(html, /Finalizer Observations|Recent packets|Votes this height/);

  observedAt = new Date(Date.now() - 91000).toISOString();
  page.poll({ data: {
    roster, finalizerCount: 12, candidateCount: 25, totalStakeZec: 100,
    finalizedHeight: 52992, tipHeight: 53000,
    liveness: { available: true, observedAt, bftHeight: 12324, bftRound: 0,
      onlineCount: 8, onlineStakeZec: 80, onlinePercent: 80 },
  } });
  html = page.render();
  assert.match(html, /Recent finalizer observations are unavailable/);
  assert.doesNotMatch(html, /Finalizer Observations|Votes this height/);
  assert.doesNotMatch(html, /title="Packet observed|title="Vote observed at this height/);
  assert.match(html, /Recent finalizer observations unavailable/);
});

test('observations and row dots expire while a foreground refresh remains pending', t => {
  const originalTimeout = global.setTimeout, originalClear = global.clearTimeout;
  t.after(() => { global.setTimeout = originalTimeout; global.clearTimeout = originalClear; });
  fakeDocument(t);
  const page = pageHarness(); page.render();
  const observedAt = new Date().toISOString();
  page.poll({ data: {
    roster: [{ identity: '02'.repeat(32), stake_zats: 10000000000, stake_zec: 100, votingEligible: true,
      connected: true, voted: true, last_connected_utc: Math.floor(Date.now() / 1000) }],
    finalizerCount: 12, candidateCount: 25, totalStakeZec: 100, finalizedHeight: 52992, tipHeight: 53000,
    liveness: { available: true, observedAt, bftHeight: 12324, bftRound: 0,
      onlineCount: 8, onlineStakeZec: 80, onlinePercent: 80,
      connectedCount: 12, connectedStakeZec: 100, connectedPercent: 100 },
  } });
  assert.match(page.render(), /Finalizer Observations/);
  let expire, delay;
  global.setTimeout = (callback, milliseconds) => { expire = callback; delay = milliseconds; return 1; };
  global.clearTimeout = () => {};
  page.runObservationEffect();
  assert.ok(delay > 0 && delay <= 90001);
  // The next poll never resolves: the hook keeps the same payload and no error.
  expire();
  const html = page.render();
  assert.match(html, /Recent finalizer observations are unavailable/);
  assert.match(html, /Recent finalizer observations unavailable/);
  assert.doesNotMatch(html, /Finalizer Observations|Recent packets|Votes this height|title="Packet observed|title="Vote observed at this height/);
});

test('a tab made visible again hides an observation that expired while its timer was throttled', t => {
  const originalTimeout = global.setTimeout, originalClear = global.clearTimeout;
  t.after(() => { global.setTimeout = originalTimeout; global.clearTimeout = originalClear; });
  global.setTimeout = () => 1; // a background tab's timer that has not fired yet
  global.clearTimeout = () => {};
  const doc = fakeDocument(t);
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  const page = pageHarness(); page.render();
  const observedAt = new Date().toISOString();
  page.poll({ data: {
    roster: [{ identity: '03'.repeat(32), stake_zats: 10000000000, stake_zec: 100, votingEligible: true,
      connected: true, voted: true, last_connected_utc: Math.floor(realNow() / 1000) }],
    finalizerCount: 12, candidateCount: 25, totalStakeZec: 100, finalizedHeight: 52992, tipHeight: 53000,
    liveness: { available: true, observedAt, bftHeight: 12324, bftRound: 0,
      onlineCount: 8, onlineStakeZec: 80, onlinePercent: 80,
      connectedCount: 12, connectedStakeZec: 100, connectedPercent: 100 },
  } });
  assert.match(page.render(), /Finalizer Observations/);
  const cleanup = page.runObservationEffect();
  assert.ok(doc.has('visibilitychange'));
  doc.fire('visibilitychange'); // still fresh: nothing changes
  assert.match(page.render(), /Finalizer Observations/);
  Date.now = () => realNow() + 91000;
  doc.fire('visibilitychange');
  assert.match(page.render(), /Recent finalizer observations are unavailable/);
  cleanup();
  assert.ok(!doc.has('visibilitychange'), 'the listener is removed with the effect');
});
