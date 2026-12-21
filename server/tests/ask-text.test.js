'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { trimEndChars, stripQuestionPunctuation, stripTrailingZeros } = require('../../lib/ask/text');
const { resolveShortcut, starters } = require('../../lib/ask/contract');

test('trailing trims match the regexes they replace', () => {
  for (const text of ['', '?', 'why?', 'why?!..', 'a!b!', '!!!', 'what is this page.']) {
    assert.equal(stripQuestionPunctuation(text), text.replace(/[?.!]+$/, ''));
  }
  for (const text of ['', '0', '000', '5000', '0500', '1.50']) {
    assert.equal(stripTrailingZeros(text), text.replace(/0+$/, ''));
  }
  assert.equal(trimEndChars('abc', ''), 'abc');
});

test('trailing trims stay linear on adversarial runs', () => {
  const started = process.hrtime.bigint();
  assert.equal(stripQuestionPunctuation(`${'!'.repeat(200_000)}x`).length, 200_001);
  assert.equal(stripTrailingZeros(`${'0'.repeat(200_000)}1`).length, 200_001);
  assert.equal(resolveShortcut(`${'!'.repeat(200_000)}x`), null);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 1_000);
});

test('starter shortcuts still ignore trailing punctuation', () => {
  const [first] = starters;
  assert.deepEqual(resolveShortcut(`${first.title.replace(/\?$/, '')}?!`), first.spec);
});
