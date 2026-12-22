'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RULE, atLeast, findBursts, burstsByChance, burstScore } = require('../lib/withdrawal-bursts');

const DAY = 86400;
const WINDOW = 90 * DAY;
const ZEC = 100_000_000;
const run = (count, amountZat, start, gap) => Array.from({ length: count }, (_, i) => ({ time: start + i * gap, amountZat }));

test('Poisson tail', () => {
  assert.equal(atLeast(0, 5), 1);
  assert.equal(atLeast(2, 0), 0);
  assert.ok(Math.abs(atLeast(1, 0.5) - (1 - Math.exp(-0.5))) < 1e-12);
  assert.ok(Math.abs(atLeast(3, 2) - (1 - 5 * Math.exp(-2))) < 1e-12);
  assert.ok(Math.abs(atLeast(5, 100) - 1) < 1e-9);
});

test('a rare amount in a burst is found, a popular one at its usual pace is not', () => {
  const rare = run(4, 17.77 * ZEC, 10 * DAY, 600);
  // 10 ZEC every half hour for 90 days: always "within an hour", never unusual.
  const popular = run(4320, 10 * ZEC, 0, 1800);
  const [burst, ...others] = findBursts([...rare, ...popular], WINDOW);
  assert.deepEqual([burst.members.length, burst.seen, others.length], [4, 4, 0]);
  assert.ok(burst.expected < RULE.maxExpected);
});

test('limits: size, pause, amount', () => {
  assert.equal(findBursts(run(2, 5 * ZEC, DAY, 60), WINDOW).length, 0);
  assert.equal(findBursts(run(4, 5 * ZEC, DAY, 3601), WINDOW).length, 0);
  assert.equal(findBursts(run(4, 0.5 * ZEC, DAY, 60), WINDOW).length, 0);
  assert.equal(findBursts(run(4, 5 * ZEC, DAY, 60), WINDOW).length, 1);
});

test('random times give almost no bursts; stronger bursts score higher', () => {
  let seed = 11;
  const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const crowd = Array.from({ length: 6000 }, () => ({ time: Math.floor(random() * WINDOW), amountZat: (1 + Math.floor(random() ** 3 * 400)) * ZEC }));
  assert.ok(burstsByChance(crowd, WINDOW, { random }) < 2);
  assert.equal(burstScore(RULE.maxExpected), 70);
  assert.ok(burstScore(1e-9) > burstScore(1e-4) && burstScore(0) === 99);
});
