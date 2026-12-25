const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const server = require('../api/lib/miner-poll');

const code = ts.transpileModule(fs.readFileSync('lib/miner-poll.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('module', 'exports', code)(mod, mod.exports);
const web = mod.exports;

const hex = (text) => Buffer.from(text, 'latin1').toString('hex');
const push = (text) => Buffer.concat([Buffer.from([text.length]), Buffer.from(text, 'latin1')]).toString('hex');

// [miner data hex, expected answers or null, reason]
const VECTORS = [
  [hex('zpoll:nu7-1:12-31/'), ['1', '2', '-', '3', '1'], 'terminated ballot'],
  [push('/MyPool/ zpoll:nu7-1:33333/'), ['3', '3', '3', '3', '3'], 'Zebra extra_coinbase_data after pool tag'],
  ['04f09f8cb8' + push('zpoll:nu7-1:1----'), ['1', '-', '-', '-', '-'], 'unterminated at end of data'],
  [hex('zpoll:nu7-1:1---- more'), ['1', '-', '-', '-', '-'], 'ends at first non-answer byte'],
  [hex('zpoll:nu7-1:12312') + '00', ['1', '2', '3', '1', '2'], 'binary byte ends the answer string'],
  [hex('zpoll:nu7-1:123121/'), null, 'six answers'],
  [hex('zpoll:nu7-1:1231/'), null, 'four answers'],
  [hex('zpoll:nu7-1:-----/'), null, 'no question answered'],
  [hex('zpoll:nu7-1:12341/'), null, 'option 4 does not exist'],
  [hex('zpoll:nu7-1:1A--1/'), null, 'letter option 10 does not exist'],
  [hex('zpoll:nu7-1:(12)---/'), null, 'multi-selection on single-choice question'],
  [hex('zpoll:nu7-1:1----2'), null, 'trailing answer character invalidates an unterminated ballot'],
  [hex('ZPOLL:NU7-1:11111/'), null, 'prefix is case-sensitive'],
  [hex('zpoll:nu7-10:11111/'), null, 'different election'],
  [hex('zpoll:nu7-1:11111A/'), null, 'answer run includes A, so six answers'],
  [hex('zpoll:nu7-1:9----/ zpoll:nu7-1:2----/'), ['2', '-', '-', '-', '-'], 'first valid occurrence counts'],
  [hex('zpoll:nu7-1:1----/ zpoll:nu7-1:2----/'), ['1', '-', '-', '-', '-'], 'later ballots have no effect'],
  [hex('zpoll:nu7-1:zpoll:nu7-1:3----/'), ['3', '-', '-', '-', '-'], 'overlapping prefix search'],
  ['', null, 'empty'],
  [null, null, 'missing'],
  ['abc', null, 'odd hex'],
  ['04f09f8cb8102f4d696e6564206279204c75786f722f', null, 'ordinary pool tag'],
];

test('web and server parsers agree with the draft ZIP ballot rules', () => {
  for (const [input, expected, reason] of VECTORS) {
    assert.deepEqual(server.parseMinerPollBallot(input, server.NU7_1), expected, `server: ${reason}`);
    assert.deepEqual(web.parseMinerPollBallot(input, web.MINER_POLL), expected, `web: ${reason}`);
  }
  assert.deepEqual(web.parseMinerPollBallot(hex('zpoll:nu7-1:12-31/').toUpperCase(), web.MINER_POLL), ['1', '2', '-', '3', '1']);
});

test('web and server share every poll definition', () => {
  const definition = ({ electionId, startHeight, endHeight, questions, options }) => ({
    electionId, startHeight, endHeight, questionCount: questions.length, optionCount: options.length,
  });
  assert.deepEqual(definition(web.MINER_POLL), server.NU7_1);
  assert.deepEqual(definition(web.SAPLING_PAUSE_POLL), server.SAPLING_PAUSE);
  assert.equal(web.minerPollBlocks(web.MINER_POLL), 38451);
  assert.equal(web.minerPollBlocks(web.SAPLING_PAUSE_POLL), 31101);
  assert.equal(web.isInMinerPollWindow(3591199, web.MINER_POLL), false);
  assert.equal(web.isInMinerPollWindow(3591200, web.MINER_POLL), true);
  assert.equal(web.isInMinerPollWindow(3629650, web.MINER_POLL), true);
  assert.equal(web.isInMinerPollWindow(3629651, web.MINER_POLL), false);
});

const getPoolName = (address) => ({ tA: 'Pool A', tB: 'Pool B' })[address] || null;
const row = (height, address, data, shielded = false) => ({
  height: String(height), hash: `h${height}`, miner_address: address, coinbase_hex: data, has_shielded_coinbase: shielded,
});

test('tally counts one vote per block relative to every block in the window', () => {
  const rows = [
    row(3591199, 'tA', hex('zpoll:nu7-1:11111/')), // before the window
    row(3591200, 'tA', hex('zpoll:nu7-1:12-31/')),
    row(3591201, 'tA', hex('zpoll:nu7-1:22222/')),
    row(3591202, 'tB', hex('/B/')),
    row(3591203, null, '', true), // shielded coinbase, no script ballot
    row(3591204, null, hex('zpoll:nu7-1:3----/'), true),
  ];
  const t = server.tallyRows(rows, { poll: server.NU7_1, tipHeight: 3591204, getPoolName });
  assert.equal(t.state, 'open');
  assert.equal(t.totalBlocks, 38451);
  assert.equal(t.observedBlocks, 5);
  assert.equal(t.expectedObservedBlocks, 5);
  assert.equal(t.blocksWithBallot, 3);
  assert.equal(t.memoUncheckedBlocks, 1);
  assert.deepEqual(t.questions[0].options.map(o => o.count), [1, 1, 1]);
  assert.deepEqual(t.questions[2].options.map(o => o.count), [0, 1, 0]);
  assert.equal(t.questions[2].unanswered, 38451 - 1);
  assert.equal(t.questions[0].options[0].pct, Math.round((1 / 38451) * 1e6) / 1e4);
  assert.deepEqual(t.pools.map(p => [p.pool, p.blocks, p.ballots, p.latest?.ballot ?? null]), [
    ['Pool A', 2, 2, '22222'],
    [null, 2, 1, '3----'], // unattributed sorts after named pools on ties
    ['Pool B', 1, 0, null],
  ]);
  assert.deepEqual(t.recentBallots.map(b => b.height), [3591204, 3591201, 3591200]);
});

test('tally lifecycle follows the 100-confirmation finality rule', () => {
  const state = (tipHeight) => server.tallyRows([], { poll: server.NU7_1, tipHeight, getPoolName }).state;
  assert.equal(state(3591199), 'upcoming');
  assert.equal(state(3591200), 'open');
  assert.equal(state(3629650), 'confirming');
  assert.equal(state(3629748), 'confirming');
  assert.equal(state(3629749), 'final');
  assert.equal(server.tallyRows([], { poll: server.NU7_1, tipHeight: 3591199, getPoolName }).expectedObservedBlocks, 0);
  assert.equal(server.tallyRows([], { poll: server.NU7_1, tipHeight: 3700000, getPoolName }).expectedObservedBlocks, 38451);
});

test('per-pool ballots credit payout addresses, never a coinbase tag claim', () => {
  const pools = require('../api/mining-pools');
  const foundryTag = hex('Foundry Zcash Pool #PrivacyMatters');
  const viaBtc = 't1MKn34KBa8Xh4g8qU8psibBXvURafphVn7';
  const rows = [
    // A spoofing miner writes Foundry's tag and its own ballot.
    row(3591200, 't1SpoofingMinerAddressxxxxxxxxxxxxx', `${foundryTag}${hex('zpoll:nu7-1:11111/')}`),
    row(3591201, viaBtc, hex('zpoll:nu7-1:22222/')),
  ];
  const t = server.tallyRows(rows, { poll: server.NU7_1, tipHeight: 3591201, getPoolName: pools.getAddressPoolName });
  assert.equal(t.blocksWithBallot, 2); // totals are unchanged: one block, one vote
  assert.deepEqual(t.pools.map(p => [p.pool, p.ballots]), [['ViaBTC', 1], [null, 1]]);
  assert.equal(t.recentBallots.find(b => b.height === 3591200).pool, null);
});

test('Sapling pause ballots answer one question and never mix with NU7.1', () => {
  const vectors = [
    [hex('zpoll:sapling-pause:1/'), ['1']],
    [push('/MyPool/ zpoll:sapling-pause:2/'), ['2']],
    [hex('zpoll:sapling-pause:3/'), ['3']],
    [hex('zpoll:sapling-pause:4/'), null],
    [hex('zpoll:sapling-pause:-/'), null],
    [hex('zpoll:sapling-pause:11/'), null],
    [hex('zpoll:sapling-pause:/'), null],
    [hex('zpoll:sapling-pause:9/ zpoll:sapling-pause:2/'), ['2']],
    [hex('zpoll:nu7-1:11111/'), null],
  ];
  for (const [input, expected] of vectors) {
    assert.deepEqual(server.parseMinerPollBallot(input, server.SAPLING_PAUSE), expected);
    assert.deepEqual(web.parseMinerPollBallot(input, web.SAPLING_PAUSE_POLL), expected);
  }
  assert.equal(server.parseMinerPollBallot(hex('zpoll:sapling-pause:1/'), server.NU7_1), null);

  const tally = (tipHeight, rows = []) => server.tallyRows(rows, { poll: server.SAPLING_PAUSE, tipHeight, getPoolName });
  assert.deepEqual([3722499, 3722500, 3753600, 3753698, 3753699].map(h => tally(h).state),
    ['upcoming', 'open', 'confirming', 'confirming', 'final']);
  const t = tally(3722502, [
    row(3722499, 'tA', hex('zpoll:sapling-pause:1/')), // before the window
    row(3722500, 'tA', hex('zpoll:sapling-pause:1/')),
    row(3722501, 'tB', hex('zpoll:sapling-pause:2/')),
    row(3722502, 'tB', hex('/B/')),
  ]);
  assert.equal(t.electionId, 'sapling-pause');
  assert.equal(t.totalBlocks, 31101);
  assert.equal(t.observedBlocks, 3);
  assert.equal(t.questions.length, 1);
  assert.deepEqual(t.questions[0].options.map(o => o.count), [1, 1, 0]);
});
