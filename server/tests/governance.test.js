const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { readBoundedJson } = require('../../lib/bounded-json');

function load(file, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, atob, URL, setTimeout, clearTimeout, console, require: name => dependencies[name] ?? (name === './bounded-json' ? { readBoundedJson } : name === './grant-rounds' ? load('lib/grant-rounds.ts') : name === './governance-upstream' ? load('lib/governance-upstream.ts', dependencies) : require(name)) });
  return exports;
}
const nu7 = load('lib/nu7-vote-results.ts');
const grantRounds = load('lib/grant-rounds.ts');
const model = load('lib/governance.ts', { './nu7-vote-results': nu7, './grant-rounds': grantRounds });
const { roundSchema, parseRoundVote, selectTrustedRounds, selectAnnouncement, TRUSTED_ENDORSER, roundHex, isGrantsRound, roundHref, GRANTS, REVIEWED_ROUND_IDS, votingWalletsFor } = model;
const resultBits = load('app/governance/ResultBits.tsx');
const grantBallot = load('lib/grant-ballot.ts');
const grantTally = load('app/governance/GrantTally.tsx', { './ResultBits': resultBits, '@/lib/grant-rounds': grantRounds, '@/lib/grant-ballot': grantBallot });
const { ProposalList } = load('app/governance/ProposalList.tsx', { './ResultBits': resultBits, './GrantTally': grantTally });
function fixture() {
  const summary = structuredClone(require('./fixtures/nu7/summary.json'));
  const tally = structuredClone(require('./fixtures/nu7/tally.json'));
  const round = roundSchema.parse({ ...summary, title: 'NU7 Scope', snapshot_height: 3459350, snapshot_blockhash: Buffer.alloc(32).toString('base64') });
  return { round, summary, tally };
}
const registry = { endorsers: [{ endorser_id: TRUSTED_ENDORSER.id, address: TRUSTED_ENDORSER.address }] };

function oversizedArray(maximum) {
  const values = new Array(maximum + 1);
  Object.defineProperty(values, 0, { get() { throw new Error('Oversized array element was visited'); } });
  return values;
}

test('governance size limits reject before parsing collection elements', () => {
  const { round, summary, tally } = fixture();
  const limits = model.GOVERNANCE_LIMITS;
  for (const [directory, endorsers, endorsements] of [
    [{ rounds: oversizedArray(limits.rounds) }, registry, {}],
    [{ rounds: [round] }, { endorsers: oversizedArray(limits.endorsers) }, {}],
    [{ rounds: [round] }, registry, { vote_round_ids: oversizedArray(limits.rounds) }],
  ]) {
    assert.throws(() => selectTrustedRounds(directory, endorsers, endorsements), error => error.issues?.length === 1 && error.issues[0].code === 'too_big');
  }
  for (const oversized of [
    { ...round, proposals: oversizedArray(limits.proposals) },
    { ...round, proposals: [{ ...round.proposals[0], options: oversizedArray(limits.options) }] },
  ]) {
    const parsed = roundSchema.safeParse(oversized);
    assert.equal(parsed.success, false);
    assert.equal(parsed.error.issues.length, 1);
    assert.equal(parsed.error.issues[0].code, 'too_big');
  }
  assert.equal(parseRoundVote(round, { ...summary, proposals: oversizedArray(limits.proposals) }, tally, 0).state, 'unavailable');
  assert.equal(parseRoundVote(round, summary, { results: oversizedArray(limits.results) }, 0).state, 'unavailable');
});

test('discovery admits reviewed NU7 and pinned-identity endorsements, not arbitrary production rounds', () => {
  const { round } = fixture();
  const other = { ...round, vote_round_id: Buffer.alloc(32, 1).toString('base64'), title: 'Test vote' };
  const directory = { rounds: [round, other] };
  assert.equal(selectTrustedRounds(directory, registry, { vote_round_ids: [] }).length, 1);
  assert.equal(selectTrustedRounds(directory, registry, { vote_round_ids: [other.vote_round_id] }).length, 2);
  assert.equal(selectTrustedRounds(directory, { endorsers: [{ endorser_id: TRUSTED_ENDORSER.id, address: 'replaced-address' }] }, { vote_round_ids: [other.vote_round_id] }).length, 1);
  assert.throws(() => selectTrustedRounds({ rounds: [round, round] }, registry, {}));
  assert.throws(() => selectTrustedRounds({ rounds: [{ ...round, proposals: [] }] }, registry, {}));
  // A reviewed round is listed without an endorsement or a trusted registry.
  const reviewed = { ...round, vote_round_id: Buffer.from([...REVIEWED_ROUND_IDS][0], 'hex').toString('base64'), title: 'Reviewed vote' };
  assert.equal(selectTrustedRounds({ rounds: [reviewed, other] }, { endorsers: [] }, { vote_round_ids: [] }).map(r => r.title).join(), 'Reviewed vote');
});

test('state transitions use chain status, closing time never fabricates results, timeout overrides finalized', () => {
  const { round, summary, tally } = fixture();
  for (const [status, state] of [[1, 'active'], [2, 'tallying'], [3, 'results'], [4, 'upcoming'], [5, 'failed'], [99, 'unavailable']]) {
    assert.equal(parseRoundVote({ ...round, status }, summary, tally, 0).state, state);
  }
  assert.equal(parseRoundVote({ ...round, status: 1 }, summary, tally, round.vote_end_time * 1000).state, 'tallying');
  assert.equal(parseRoundVote({ ...round, tally_timed_out: true }, summary, tally, 0).state, 'failed');
});

test('finalized results require exact round, registered options and matching nonzero totals', () => {
  const mutations = [
    (s, t) => { t.results.pop(); },
    (s, t) => { t.results.push(t.results[0]); },
    (s, t) => { t.results[0].total_value++; },
    (s) => { s.proposals[0].title = 'Different question'; },
    (s) => { s.proposals[0].options[0].label = 'Changed option'; },
    (s) => { s.proposals[0].options[0].index = 1; },
    (s) => { s.proposals[1] = s.proposals[0]; },
    (s) => { s.vote_round_id = Buffer.alloc(32, 1).toString('base64'); },
    (s) => { s.vote_end_time++; },
    (s) => { s.proposals[0].options[0].total_value = '9007199254740992'; },
  ];
  for (const mutate of mutations) {
    const { round, summary, tally } = fixture();
    mutate(summary, tally);
    assert.equal(parseRoundVote(round, summary, tally, 0).state, 'unavailable', mutate.toString());
  }
});

test('generic renderer supports 37 proposals, quantized ZEC and all-zero finalized choices', () => {
  const { round, summary, tally } = fixture();
  const newId = Buffer.alloc(32, 2).toString('base64');
  round.vote_round_id = summary.vote_round_id = newId;
  round.proposals = summary.proposals = Array.from({ length: 37 }, (_, n) => ({ id: n + 1, title: `Grant ${n + 1}`, description: 'Completed work', options: [{ index: 0, label: 'Accept', description: '', total_value: 0 }, { index: 1, label: 'Reject', description: '', total_value: 0 }] }));
  tally.results = summary.proposals.flatMap(p => p.options.map(o => ({ vote_round_id: newId, proposal_id: p.id, vote_decision: o.index, total_value: 0 })));
  const vote = parseRoundVote(round, summary, tally, 0);
  assert.equal(vote.state, 'results');
  assert.equal(vote.zecPerUnit, 0.125);
  const html = renderToStaticMarkup(React.createElement(ProposalList, { proposals: vote.proposals, published: true, zecPerUnit: vote.zecPerUnit }));
  assert.equal((html.match(/<details/g) || []).length, 37);
  assert.match(html, /Search proposals/);
  // Nothing counted: shares read as unknown, never 0% or NaN.
  assert.match(html, /—/);
  assert.doesNotMatch(html, /NaN|Infinity|Top choice|Approved/);
  const table = renderToStaticMarkup(React.createElement(ProposalList, { proposals: vote.proposals, published: true, zecPerUnit: vote.zecPerUnit, variant: 'grants' }));
  assert.equal((table.match(/<details/g) || []).length, 37);
  assert.match(table, /Strongest lean/);
  assert.doesNotMatch(table, /NaN|Infinity/);
});

test('grant table keeps both rejection options apart and leans on them combined', () => {
  const grant = { id: 1, title: 'Grant', description: '', options: [
    { index: 0, label: 'Accept', description: '', total_value: 6 },
    { index: 1, label: 'Reject - Do Not Support the Proposed Project', description: '', total_value: 2 },
    { index: 2, label: 'Reject - Would Reconsider in a Future Round at a Lower Amount', description: '', total_value: 1 },
    { index: 3, label: 'Abstain', description: '', total_value: 1 },
  ] };
  const table = renderToStaticMarkup(React.createElement(ProposalList, { proposals: [grant], published: true, zecPerUnit: 0.125, variant: 'grants' }));
  // A 60%, R 20%, L 10%, Ab 10%; lean = (6 - 2 - 1) / 9 = +33 points.
  assert.match(table, /aria-label="Accept 60\.0%, Reject 20\.0%, Lower amount 10\.0%, Abstain 10\.0%"/);
  assert.match(table, />\+33</);
  const odd = { ...grant, options: [{ index: 0, label: 'Option A', description: '', total_value: 1 }, { index: 1, label: 'Abstain', description: '', total_value: 1 }] };
  const rows = renderToStaticMarkup(React.createElement(ProposalList, { proposals: [odd], published: true, zecPerUnit: 0.125, variant: 'grants' }));
  assert.doesNotMatch(rows, /Strongest lean/);
  assert.match(rows, />Q1</);
});

test('official discussion identity connects an announcement without ambiguous title matching', () => {
  const { round } = fixture();
  assert.equal(isGrantsRound({ ...round, title: GRANTS.title }), false);
  assert.equal(isGrantsRound({ ...round, discussion_url: GRANTS.source }), true);
  assert.equal(isGrantsRound({ ...round, discussion_url: GRANTS.source.replace('forum.zcashcommunity.com', 'evil.example') }), false);
  assert.equal(isGrantsRound({ ...round, discussion_url: GRANTS.source.replace('59298', '592980') }), false);
  // Each curated round keeps its own identity: Q3's thread never matches Q4.
  const q3 = grantRounds.grantRoundBySlug('retroactive-grants-q3-2026');
  assert.equal(isGrantsRound({ ...round, discussion_url: q3.source }), false);
  assert.equal(isGrantsRound({ ...round, discussion_url: q3.source }, q3), true);
  assert.equal(model.grantRoundOf({ ...round, discussion_url: q3.source }).slug, q3.slug);
  assert.equal(roundHref(round), '/governance/nu7');
  const next = { ...round, vote_round_id: Buffer.alloc(32, 1).toString('base64'), discussion_url: GRANTS.source };
  assert.equal(roundHref(next), `/governance/${roundHex(next.vote_round_id)}`);
});

test('announcements prioritize active voting, expire, and suppress stale actionable claims', () => {
  const { round, summary, tally } = fixture();
  const now = Date.parse('2026-12-12T00:00:00Z');
  const result = parseRoundVote(round, summary, tally, now);
  const catalog = { votes: [result], checkedAt: now, unavailable: false };
  // Q3-style date-only notice in the week before voting: no invented timer, no hint.
  const upcoming = selectAnnouncement(catalog, now);
  assert.equal(upcoming.key, `${GRANTS.slug}:upcoming`);
  assert.equal(upcoming.text, 'Q4 2026 grants voting opens December 17 · Review the proposals');
  assert.equal(upcoming.snapshotHeight, undefined);
  assert.equal(upcoming.hint, undefined);
  assert.equal(selectAnnouncement({ ...catalog, checkedAt: Date.parse('2026-11-20T00:00:00Z') }, Date.parse('2026-11-20T00:00:00Z')), null);
  const active = { ...result, id: 'other', state: 'active', round: { ...round, vote_end_time: now / 1000 + 3600 } };
  assert.equal(selectAnnouncement({ ...catalog, votes: [result, active] }, now).key, 'other:active');
  // Only a registered round's snapshot block drives a countdown and the shield hint.
  const preparing = { ...result, id: 'q4', state: 'upcoming', round: { ...round, snapshot_height: 3650000, discussion_url: GRANTS.source } };
  const prepared = selectAnnouncement({ ...catalog, votes: [result, preparing] }, now);
  assert.equal(prepared.key, 'q4:snapshot');
  assert.equal(prepared.snapshotHeight, 3650000);
  assert.match(prepared.hint, /Ironwood/);
  // Before the submission deadline and after the voting date, nothing is announced from the calendar.
  assert.equal(selectAnnouncement({ ...catalog, checkedAt: Date.parse('2026-12-17T00:00:00Z') }, Date.parse('2026-12-17T00:00:00Z')), null);
  // Results stay bounded by the on-chain closing time and freshness.
  const closed = round.vote_end_time * 1000 + 3600_000;
  assert.equal(selectAnnouncement({ ...catalog, checkedAt: closed }, closed).key, `${result.id}:results`);
  assert.equal(selectAnnouncement({ ...catalog, checkedAt: 0 }, closed), null);
  assert.equal(selectAnnouncement({ ...catalog, votes: [{ ...result, state: 'unavailable' }], checkedAt: closed }, closed), null);
});

test('Q4 2026 itemized proposals match the organizer totals for every category', () => {
  const round = grantRounds.CURRENT_GRANT_ROUND;
  const totals = grantRounds.grantTotals(round);
  assert.equal(totals.count, round.statedTotals.proposals);
  assert.equal(totals.requestedUsd, round.statedTotals.requestedUsd);
  // FPF's category table lists Tools at $242,533 with #76 at its earlier $1,690; the application, the
  // review entry, the registered ballot and FPF's $5,867,355 grand total all use $1,620.
  const expected = { security: [15, 1_213_750], core: [8, 2_237_350], wallets: [9, 729_345], payments: [7, 470_380], tools: [12, 242_463], community: [3, 916_067], admin: [1, 58_000] };
  for (const { category, count, requestedUsd } of totals.byCategory) assert.deepEqual([count, requestedUsd], expected[category], category);
  const issues = round.proposals.map(p => p.github).filter(n => n !== null);
  assert.equal(new Set(issues).size, issues.length);
  assert.equal(round.proposals.filter(p => p.ownApplication).length, 1);
});

test('grant phases follow the official schedule without inventing a voting start time', () => {
  const round = grantRounds.CURRENT_GRANT_ROUND;
  const at = iso => grantRounds.grantPhase(round, Date.parse(iso)).phase;
  assert.equal(at('2026-11-13T19:59:59Z'), 'submissions');
  assert.equal(at('2026-11-15T12:00:00Z'), 'between');
  assert.equal(at('2026-11-16T00:00:00Z'), 'review');
  assert.equal(at('2026-12-16T20:00:00Z'), 'awaiting-vote');
  assert.equal(at('2026-12-17T00:00:00Z'), 'voting');
  assert.equal(at('2026-12-29T20:00:00Z'), 'closed');
});

test('directory freshness decides whether a missing round is authoritative independently of tally freshness', () => {
  const now = Date.now();
  const oldTally = { votes: [], checkedAt: now - 600_001, directoryCheckedAt: now, unavailable: false };
  assert.equal(model.catalogIsStale(oldTally, now), true);
  assert.equal(model.catalogDirectoryIsStale(oldTally, now), false);
  assert.equal(model.catalogDirectoryIsStale({ ...oldTally, directoryCheckedAt: now - 600_001 }, now), true);
  assert.equal(model.catalogDirectoryIsStale({ ...oldTally, unavailable: true }, now), true);
});

test('governance pages keep a one-minute ISR boundary when catalog work is shared across requests', () => {
  for (const file of ['app/governance/page.tsx', 'app/governance/[slug]/page.tsx']) {
    assert.match(fs.readFileSync(file, 'utf8'), /export const revalidate = 60;/);
  }
});

test('new governance routes resolve missing resources and non-mainnet before HTML streaming', async () => {
  const { round } = fixture();
  let calls = 0;
  const request = load('lib/governance-request.ts', {
    './refresh-cache': { createRefreshCache: ({ load }) => load },
    './governance': model, './nu7-vote-results': nu7,
    './server-fetch': { fetchWithDeadline: async url => {
      calls++;
      const body = url.endsWith('/rounds') ? { rounds: [round] } : url.endsWith('/endorsers') ? registry : { vote_round_ids: [round.vote_round_id] };
      return Response.json(body);
    } },
  });
  for (const network of ['testnet', 'crosslink-testnet']) {
    assert.equal((await request.resolveGovernanceRequest('/governance', network)).status, 404);
  }
  assert.equal((await request.resolveGovernanceRequest('/governance/not-a-vote', 'mainnet')).status, 404);
  assert.equal(calls, 0);
  assert.equal((await request.resolveGovernanceRequest(`/governance/${nu7.NU7_ROUND_ID}`, 'mainnet')).status, 308);
  assert.equal((await request.resolveGovernanceRequest(`/governance/${'0'.repeat(64)}`, 'mainnet')).status, 404);
  assert.equal(calls, 3);
  // A split round's page never redirects, even if only one of its ballots is visible; a single-ballot round does.
  for (const [slug, status] of [['retroactive-grants-q4-2026', 200], ['retroactive-grants-q3-2026', 308]]) {
    const registered = { ...round, vote_round_id: Buffer.alloc(32, 7).toString('base64'), discussion_url: grantRounds.grantRoundBySlug(slug).source };
    const routed = load('lib/governance-request.ts', {
      './refresh-cache': { createRefreshCache: () => async () => ({ rounds: [registered], checkedAt: Date.now() }) },
      './governance': model, './nu7-vote-results': nu7, './server-fetch': {},
    });
    assert.equal((await routed.resolveGovernanceRequest(`/governance/${slug}`, 'mainnet')).status, status);
  }
  const outage = load('lib/governance-request.ts', {
    './refresh-cache': { createRefreshCache: () => async () => { throw new Error('offline'); } },
    './governance': model, './nu7-vote-results': nu7, './server-fetch': {},
  });
  assert.equal((await outage.resolveGovernanceRequest(`/governance/${'0'.repeat(64)}`, 'mainnet')).status, 503);
  assert.equal((await outage.resolveGovernanceRequest(`/governance/${GRANTS.slug}`, 'mainnet')).status, 200);
  assert.equal((await outage.resolveGovernanceRequest('/governance/retroactive-grants-q3-2026', 'mainnet')).status, 200);
  assert.equal((await outage.resolveGovernanceRequest('/governance/retroactive-grants-q9-2026', 'mainnet')).status, 404);
});

test('a failed historical tally fetch does not suppress discovery of an active vote', async () => {
  const { round } = fixture();
  const active = { ...round, vote_round_id: Buffer.alloc(32, 8).toString('base64'), status: 1, vote_end_time: Math.floor(Date.now() / 1000) + 3600 };
  const data = load('lib/governance-data.ts', {
    react: { cache: fn => fn }, 'next/cache': { unstable_cache: fn => fn }, './governance': model,
    './server-fetch': { fetchWithDeadline: async url => {
      const payload = url.endsWith('/rounds') ? { rounds: [round, active] } : url.endsWith('/endorsers') ? registry : url.includes('/endorsed-rounds/') ? { vote_round_ids: [active.vote_round_id] } : null;
      return Response.json(payload, { status: payload === null ? 503 : 200 });
    } },
  });
  const catalog = await data.getGovernanceCatalog();
  assert.equal(catalog.unavailable, false);
  assert.equal(catalog.votes.length, 2);
  assert.equal(catalog.votes.find(v => v.id === roundHex(active.vote_round_id)).state, 'active');
  assert.equal(catalog.votes.find(v => v.id === nu7.NU7_ROUND_ID).state, 'unavailable');
});

function grantsFixture() {
  return {
    round: roundSchema.parse(structuredClone(require('./fixtures/grants-q3/round.json'))),
    summary: structuredClone(require('./fixtures/grants-q3/summary.json')),
    tally: structuredClone(require('./fixtures/grants-q3/tally.json')),
  };
}

test('published Q3 grants accept a sparse zero-vote tally and announce all 37 results', () => {
  const { round, summary, tally } = grantsFixture();
  const now = round.vote_end_time * 1000 + 3600_000;
  assert.equal(tally.results.length, 147);
  const vote = parseRoundVote(round, summary, tally, now);
  assert.equal(vote.state, 'results');
  assert.equal(vote.proposals.length, 37);
  assert.equal(vote.proposals.find(p => p.id === 3).options.find(o => o.index === 2).total_value, 0);
  const announcement = selectAnnouncement({ votes: [vote], checkedAt: now, unavailable: false }, now);
  assert.equal(announcement.key, `${vote.id}:results`);
  assert.match(announcement.text, /results are live/);
  const html = renderToStaticMarkup(React.createElement(ProposalList, { proposals: vote.proposals, published: true, zecPerUnit: vote.zecPerUnit }));
  assert.equal((html.match(/<details/g) || []).length, 37);
  assert.match(html, /0\.00%/);
  assert.match(html, /CipherPay/);
});

test('sparse tallies still reject missing nonzero, mismatched, duplicate and unknown results', () => {
  const mutations = [
    (s, t) => { t.results.shift(); },
    (s, t) => { t.results.push(t.results[0]); },
    (s, t) => { t.results.push({ ...t.results[0], proposal_id: 999 }); },
    (s, t) => { t.results.push({ ...t.results[0], vote_decision: 99 }); },
    (s, t) => { t.results[0].total_value++; },
    (s) => { s.proposals.find(p => p.id === 3).options.find(o => o.index === 2).total_value = 1; },
    (s) => { s.proposals.find(p => p.id === 3).options.pop(); },
  ];
  for (const mutate of mutations) {
    const { round, summary, tally } = grantsFixture();
    mutate(summary, tally);
    assert.equal(parseRoundVote(round, summary, tally, 0).state, 'unavailable', mutate.toString());
  }
});

test('catalog publishes the live Q3 sparse tally instead of falling back to unavailable', async () => {
  const { round, summary, tally } = grantsFixture();
  const data = load('lib/governance-data.ts', {
    react: { cache: fn => fn }, 'next/cache': { unstable_cache: fn => fn }, './governance': model,
    './server-fetch': { fetchWithDeadline: async url => {
      const payload = url.endsWith('/rounds') ? { rounds: [round] }
        : url.endsWith('/endorsers') ? registry
        : url.includes('/endorsed-rounds/') ? { vote_round_ids: [round.vote_round_id] }
        : url.includes('/vote-summary/') ? summary : tally;
      return Response.json(payload);
    } },
  });
  const catalog = await data.getGovernanceCatalog();
  assert.equal(catalog.unavailable, false);
  assert.equal(catalog.votes[0].state, 'results');
});

test('wallet support is per round: Vizor only for the post-quantum vote, all wallets otherwise', () => {
  assert.equal(votingWalletsFor('095338dee37c7d27148ce3334d0b7500796a59a2a54ddf9822d382529be4c311').map(w => w.name).join(), 'Vizor');
  assert.equal(votingWalletsFor('290ce255ee4c4d63457a55b3e72e07c579e44b6e578438a01c3eaad5c158991e').map(w => w.name).join(), 'Zodl,Vizor,Zkool');
  assert.equal(votingWalletsFor().map(w => w.name).join(), 'Zodl,Vizor,Zkool');
});

test('live revealed-share counts render as shares, never ZEC, and fail closed on ballot mismatch', () => {
  const { round } = fixture();
  const live = { vote_round_id: round.vote_round_id, status: 1, proposals: round.proposals.map(p => ({ id: p.id, title: p.title,
    // Protobuf omits a zero index and zero counts.
    options: p.options.map((o, i) => ({ ...(o.index ? { index: o.index } : {}), label: o.label, ...(i === 0 ? { ballot_count: 1214 } : i === 1 ? { ballot_count: '45' } : {}) })) })) };
  const proposals = model.parseLiveShares(round, live);
  assert.equal(proposals.length, round.proposals.length);
  assert.deepEqual(proposals[0].options.map(o => o.total_value).slice(0, 3), [1214, 45, 0]);
  assert.equal(proposals[0].description, round.proposals[0].description);
  const html = renderToStaticMarkup(React.createElement(ProposalList, { proposals, published: false, live: true, zecPerUnit: 0.125 }));
  assert.match(html, /Live tally/);
  assert.match(html, /1,214 shares/);
  assert.match(html, /not ZEC/);
  assert.doesNotMatch(html, /\d ZEC</);
  for (const mutate of [
    s => { s.status = 3; },
    s => { s.vote_round_id = Buffer.alloc(32, 9).toString('base64'); },
    s => { s.proposals.pop(); },
    s => { s.proposals[0].title = 'Other'; },
    s => { s.proposals[0].options[1].label = 'Other'; },
    s => { s.proposals[0].options.push({ index: 99, label: 'Extra' }); },
    s => { s.proposals[1].id = s.proposals[0].id; },
  ]) {
    const copy = structuredClone(live);
    mutate(copy);
    assert.equal(model.parseLiveShares(round, copy), null);
  }
});

test('grant ballot rows join reviewed proposals by FPF issue number and parse both title formats', () => {
  const { parseBallotTitle, parseBallotDescription, grantBallotInfo } = grantBallot;
  assert.deepEqual({ ...parseBallotTitle('Vizor — Vizor (chainapsis) — $520,000 USD') }, { title: 'Vizor', applicant: 'Vizor (chainapsis)', requestedUsd: 520000 });
  assert.deepEqual({ ...parseBallotTitle('Zcash Grants Hub — $3,050 USD (Daniel Goh)') }, { title: 'Zcash Grants Hub', applicant: 'Daniel Goh', requestedUsd: 3050 });
  assert.deepEqual({ ...parseBallotTitle('Plain title') }, { title: 'Plain title', applicant: null, requestedUsd: null });
  const description = 'Work.\n\n- Category: Explorers, Developer & Privacy Tools\n- GitHub: [Issue 92](https://github.com/Financial-Privacy-Foundation/ZcashCoinholderGrantsProgram/issues/92)';
  assert.deepEqual({ ...parseBallotDescription(description) }, { github: 92, category: 'tools' });
  const q4 = grantRounds.GRANT_ROUNDS[0].proposals;
  const own = grantBallotInfo({ title: 'Zecblock — Kenbak — $125,000 USD', description }, q4);
  assert.equal(own.ownApplication, true);
  assert.equal(own.requestedUsd, 125000);
  // A title match alone never borrows curated data.
  const stranger = grantBallotInfo({ title: 'Zecblock — Someone — $1 USD', description: 'No issue link' }, q4);
  assert.equal(stranger.ownApplication, false);
  assert.equal(stranger.summary, null);
  // The registered ballot and the application state $1,620 for #76; the round totals follow.
  assert.equal(q4.find(p => p.github === 76).requestedUsd, 1620);
  assert.equal(q4.reduce((n, p) => n + p.requestedUsd, 0), grantRounds.GRANT_ROUNDS[0].statedTotals.requestedUsd);
});

test('a grants round split into two ballots links its parts and searches across them', () => {
  const parts = load('lib/grant-parts.ts', { './grant-ballot': grantBallot, './governance': model, './grant-rounds': grantRounds });
  const { round } = fixture();
  const q4 = grantRounds.GRANT_ROUNDS[0];
  const repo = grantRounds.GRANTS_REPO;
  const ballot = (id, part, issues, discussion_url = q4.source) => {
    const registered = { ...round, title: `Q4 2026 CDRGP, Part ${part} of 2`, discussion_url,
      proposals: issues.map((issue, i) => ({ ...round.proposals[0], id: i + 1, title: `Item ${issue}`, description: `${repo}/issues/${issue}` })) };
    return { id, href: `/governance/${id}`, title: registered.title, description: '', state: 'active', round: registered, proposals: registered.proposals, zecPerUnit: null };
  };
  const two = ballot('a', 2, [107, 118]);
  const one = ballot('b', 1, [126, 124]);
  assert.equal(parts.grantParts([two], { ...q4, splitBallots: false }).length, 0);
  assert.equal(parts.grantParts([two], q4).length, 1);
  assert.equal(parts.grantParts([two, ballot('c', 1, [126], 'https://evil.example/t/59298')], q4).length, 1);
  const result = parts.grantParts([two, one], q4);
  assert.deepEqual(Array.from(result, p => p.label), ['Part 1', 'Part 2']);
  assert.equal(result[0].requestedUsd, 1_790_000);
  assert.equal(result[0].largest.title, 'ZODL Q3 2026 Core Protocol Development');
  const now = Date.now();
  for (const vote of [one, two]) vote.round.vote_end_time = Math.floor(now / 1000) + 86_400;
  const catalog = votes => ({ votes, checkedAt: now, unavailable: false });
  assert.equal(selectAnnouncement(catalog([two, one]), now).href, `/governance/${q4.slug}`);
  assert.equal(selectAnnouncement(catalog([two]), now).href, '/governance/a');
  for (const state of ['upcoming', 'results']) {
    const at = state === 'results' ? now + 2 * 86_400_000 : now;
    const staged = { ...catalog([{ ...two, state }, { ...one, state }]), checkedAt: at };
    assert.equal(selectAnnouncement(staged, at).href, `/governance/${q4.slug}`);
  }
  // One unpriced item: no partial total.
  assert.equal(parts.grantParts([two, ballot('b', 1, [126, 999_999])], q4)[0].requestedUsd, null);
  assert.equal(parts.grantParts([two, ballot('b', 1, [126, 999_999])], q4)[0].largest, null);

  const { GrantRoundParts } = load('app/governance/GrantRoundParts.tsx', { '@/lib/governance': model, '@/lib/grant-rounds': grantRounds });
  const html = renderToStaticMarkup(React.createElement(GrantRoundParts, { parts: parts.grantParts([two, one], q4), now, currentId: 'a' }));
  assert.match(html, /href="\/governance\/b"/);
  assert.match(html, /4 proposals are split.*Vote on each ballot separately/);
  const later = renderToStaticMarkup(React.createElement(GrantRoundParts, { parts: parts.grantParts([two, one], q4), now: now + 2 * 86_400_000 }));
  assert.doesNotMatch(later, /Voting open|Vote on each/);
  // Searching one ballot finds the other's proposals, with or without the live tally.
  const other = [{ label: 'Part 1', href: '/governance/b', proposals: result[0].proposals }];
  const search = query => renderToStaticMarkup(React.createElement(grantTally.OtherPartMatches, { query, parts: other }));
  assert.match(search('#126'), /href="\/governance\/b".*ZODL Q3 2026/);
  assert.match(search(' Zodl '), /ZODL Q3 2026/);
  assert.doesNotMatch(search(''), /Part 1/);
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
});

test('a split round shows one snapshot block only when its ballots agree', () => {
  const parts = load('lib/grant-parts.ts', { './grant-ballot': grantBallot, './governance': model, './grant-rounds': grantRounds });
  const { GetReadyToVote } = load('app/governance/GrantRoundOverview.tsx', { '@/lib/grant-rounds': grantRounds });
  const { round } = fixture();
  const q4 = grantRounds.GRANT_ROUNDS[0];
  const ballot = (part, snapshot_height, state = 'upcoming') => {
    const registered = { ...round, title: `Q4 2026 CDRGP, Part ${part} of 2`, discussion_url: q4.source, snapshot_height };
    return { id: `part-${part}`, href: `/governance/part-${part}`, title: registered.title, description: '', state, round: registered, proposals: [], zecPerUnit: null };
  };
  const now = Date.now();
  const announce = votes => selectAnnouncement({ votes, checkedAt: now, unavailable: false }, now);
  const notices = votes => parts.partSnapshots(parts.grantParts(votes, q4));
  const plain = votes => Array.from(notices(votes), n => ({ ...n }));
  const page = votes => renderToStaticMarkup(React.createElement(GetReadyToVote, { round: q4, snapshots: notices(votes) }));

  const same = [ballot(2, 3_685_010), ballot(1, 3_685_010)];
  assert.deepEqual(plain(same), [{ label: 'This round', height: 3_685_010 }]);
  assert.match(page(same), /This round’s snapshot is <a[^>]*>block 3,685,010/);
  assert.equal(announce(same).snapshotHeight, 3_685_010);

  const split = [ballot(2, 3_684_990), ballot(1, 3_685_010)];
  assert.deepEqual(plain(split), [{ label: 'Part 1', height: 3_685_010 }, { label: 'Part 2', height: 3_684_990 }]);
  assert.match(page(split), /Part 1, <a[^>]*>block 3,685,010<\/a>; Part 2, <a[^>]*>block 3,684,990/);
  assert.doesNotMatch(page(split), /This round’s snapshot/);
  // The banner has no single block to count down to, whichever ballot comes first.
  for (const votes of [split, [...split].reverse()]) {
    const notice = announce(votes);
    assert.equal(notice.snapshotHeight, undefined);
    assert.equal(notice.key, `${q4.slug}:snapshot`);
    assert.equal(notice.href, `/governance/${q4.slug}`);
    assert.doesNotMatch(notice.text, /\d,\d{3}/);
    assert.equal(notice.hint, model.SPLIT_SHIELD_HINT);
  }
  // One part known, or only one still to open: name that ballot, not the round.
  assert.deepEqual(plain([ballot(2, 3_684_990)]), [{ label: 'Part 2', height: 3_684_990 }]);
  assert.deepEqual(plain([ballot(1, 3_685_010, 'tallying'), ballot(2, 3_684_990)]), [{ label: 'Part 2', height: 3_684_990 }]);
  assert.match(page([]), /has not been announced/);
});

test('hub rows: open means chain-confirmed, soonest first, split ballots grouped, exceptions named', () => {
  const parts = load('lib/grant-parts.ts', { './grant-ballot': grantBallot, './governance': model, './grant-rounds': grantRounds });
  const { buildHub, hubTimeLeft } = load('lib/governance-hub.ts', { './governance': model, './grant-parts': parts, './grant-rounds': grantRounds });
  const { round } = fixture();
  const now = Date.parse('2026-12-25T17:00:00Z');
  const q4 = grantRounds.GRANT_ROUNDS[0];
  const vote = (id, state, end, status = 1, extra = {}) => {
    const registered = { ...round, status, discussion_url: '', vote_end_time: Date.parse(end) / 1000, ...extra };
    return { id, href: `/governance/${id}`, title: extra.title ?? id, description: '', state, round: registered, proposals: [], zecPerUnit: null };
  };
  const part = (n, end = '2026-12-29T20:00:00Z', state = 'active') => vote(`p${n}`, state, end, 1, { title: `Q4 2026 CDRGP, Part ${n} of 2`, discussion_url: q4.source });
  const hub = (votes, polls = []) => JSON.parse(JSON.stringify(buildHub({ votes, checkedAt: now, unavailable: false }, polls, now)));

  const open = hub([vote('sapling', 'active', '2027-01-05T20:00:00Z'), part(2), part(1)]).open;
  assert.deepEqual(open.map(r => r.title), ['Q4 2026 Retroactive Grants', 'sapling']);
  assert.equal(open[0].href, `/governance/${q4.slug}`);
  assert.equal(open[0].when, 'Closes 29 Dec 2026');
  assert.equal(open[0].timeLeft, '4 days left');
  assert.deepEqual(open[0].parts.map(p => [p.label, p.href, p.when]), [['Part 1', '/governance/p1', undefined], ['Part 2', '/governance/p2', undefined]]);

  // Different deadlines are never merged; parts in different sections stand alone.
  const uneven = hub([part(1), part(2, '2026-12-30T20:00:00Z')]).open[0];
  assert.equal(uneven.when, undefined);
  assert.equal(uneven.timeLeft, undefined);
  assert.deepEqual(uneven.parts.map(p => p.when), ['Closes 29 Dec 2026', 'Closes 30 Dec 2026']);
  const mixed = hub([part(1), part(2, '2026-12-24T20:00:00Z', 'tallying')]);
  assert.equal(mixed.open[0].title, 'Q4 2026 Retroactive Grants, Part 1');
  assert.equal(mixed.past[0].title, 'Q4 2026 Retroactive Grants, Part 2');

  // An elapsed deadline is not confirmed counting, and unfinished votes come first.
  const past = hub([vote('done', 'results', '2026-12-24T20:00:00Z', 3), vote('late', 'tallying', '2026-12-20T20:00:00Z', 1), vote('counting', 'tallying', '2026-12-19T20:00:00Z', 2),
    vote('failed', 'failed', '2026-12-10T20:00:00Z', 5), vote('missing', 'unavailable', '2026-12-09T20:00:00Z', 3)]).past;
  assert.deepEqual(past.map(r => [r.title, r.tone, r.badge]), [['late', 'counting', 'Voting deadline passed'], ['counting', 'counting', 'Tallying'], ['done', 'closed', undefined],
    ['failed', 'problem', 'Vote unsuccessful'], ['missing', 'problem', 'Results unavailable']]);
  assert.equal(hub([vote('odd', 'unavailable', '2026-12-09T20:00:00Z', 99)]).unknown[0].badge, 'Status unavailable');

  // Miner polls: the chain count decides the phase even when the estimates have passed.
  const poll = { electionId: 'x', path: '/governance/x', title: 'Miner poll', startHeight: 1000, endHeight: 2000, estimatedStart: '2026-11-20T00:00:00Z', estimatedEnd: '2026-12-01T02:59:00Z' };
  assert.equal(hub([], [{ poll, tally: { state: 'open' } }]).open[0].when, 'Closes around 1 Dec 2026');
  assert.equal(hub([], [{ poll, tally: { state: 'open' } }]).open[0].timeLeft, undefined);
  const unknown = hub([], [{ poll, tally: null }]);
  assert.equal(unknown.unknown[0].badge, 'Status unavailable');
  assert.equal(unknown.open.length + unknown.past.length + unknown.upcoming.length, 0);
  assert.match(unknown.unknown[0].blocks, /1,000 to 2,000/);

  assert.equal(hubTimeLeft(now + 86_400_000, now), '1 day left');
  assert.equal(hubTimeLeft(now + 3 * 3_600_000, now), '3 hours left');
  assert.equal(hubTimeLeft(now + 60_000, now), 'Less than an hour left');
  assert.equal(hubTimeLeft(now - 60_000, now), undefined);
});
