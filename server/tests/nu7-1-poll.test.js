const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const code = ts.transpileModule(fs.readFileSync('lib/nu7-1-poll.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('module', 'exports', code)(mod, mod.exports);
const poll = mod.exports;

test('every panel answers all five questions with one constant ballot count', () => {
  // Nu71Results lays out a fixed 7-column grid: coinholders, these five panels, miners.
  assert.equal(poll.NU7_1_PANELS.length, 5);
  assert.match(fs.readFileSync('app/governance/Nu71Results.tsx', 'utf8'), /repeat\(7,/);
  // A panel ballot answers each question once, so each question sums to the ballots cast.
  const ballots = { zcap: [145, 146, 145, 146, 145], caucus: 45, zechub: 23, brasil: 18, espanol: 16 };
  for (const panel of poll.NU7_1_PANELS) {
    assert.equal(panel.counts.length, poll.NU7_1_QUESTIONS.length, panel.key);
    panel.counts.forEach((counts, i) => {
      assert.equal(counts.length, 3, `${panel.key} Q${i + 1}`);
      const expected = Array.isArray(ballots[panel.key]) ? ballots[panel.key][i] : ballots[panel.key];
      assert.equal(counts.reduce((s, c) => s + c, 0), expected, `${panel.key} Q${i + 1}`);
    });
    if (panel.eligible) assert.ok(Math.max(...panel.counts.map(c => c[0] + c[1] + c[2])) <= panel.eligible);
  }
});

test('answerCounts maps labels to support/oppose/abstain regardless of option order', () => {
  assert.deepEqual(poll.answerCounts([{ label: 'Support', total_value: 5 }, { label: 'Oppose', total_value: 2 }, { label: 'Abstain', total_value: 1 }]), [5, 2, 1]);
  assert.deepEqual(poll.answerCounts([{ label: 'Abstain', total_value: 1 }, { label: 'Support', total_value: 5 }, { label: 'Oppose', total_value: 2 }]), [5, 2, 1]);
  assert.equal(poll.answerCounts([{ label: 'Yes', total_value: 1 }, { label: 'Oppose', total_value: 2 }, { label: 'Abstain', total_value: 1 }]), null);
  assert.equal(poll.answerCounts([{ label: 'Support', total_value: 1 }, { label: 'Oppose', total_value: 2 }]), null);
});

test('leadingAnswer reports ties and empty tallies as no leader', () => {
  assert.equal(poll.leadingAnswer([3, 1, 0]), 'support');
  assert.equal(poll.leadingAnswer([0, 2, 8548]), 'abstain');
  assert.equal(poll.leadingAnswer([11, 11, 1]), null);
  assert.equal(poll.leadingAnswer([0, 0, 0]), null);
});

test('vote pages never link the retired voting.valargroup.org site root', () => {
  // The host now 404s; only its /prod/ config file is still served.
  for (const file of ['app/governance/[slug]/page.tsx', 'app/governance/page.tsx', 'app/governance/nu7/VoteResults.tsx', 'app/governance/HowToVote.tsx']) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /voting\.valargroup\.org(?!\/prod\/)/, file);
  }
});

