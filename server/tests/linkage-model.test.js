const { test } = require('node:test');
const assert = require('node:assert/strict');
const { scoreLinks, reverseTime, calibrate } = require('../lib/linkage-model');
const { evaluate } = require('../scripts/measure-privacy-linkage');

const DAY = 86400; const T = 100 * DAY;
let id = 0;
const flow = (type, time, amountZat) => ({ txid: `t${id++}`, time, type, amountZat, pool: 'ironwood' });

test('a rare exact amount minutes apart outranks a common amount or a long wait', () => {
  const rare = [flow('shield', T, 1234567891), flow('deshield', T + 300, 1234567891)];
  const slow = [flow('shield', T, 2234567891), flow('deshield', T + 6 * DAY, 2234567891)];
  const common = Array.from({ length: 200 }, (_, i) => flow('shield', T - i * 3600, 100000000));
  common.push(flow('deshield', T + 300, 100000000));
  const score = (flows) => scoreLinks(flows)[0].score;
  assert.ok(score(rare) > 0.98);
  assert.ok(score(rare) > score(slow));
  assert.ok(score(common) < 0.2); // calibrated link thresholds sit above 0.5
});

test('one deposit cannot be a confident source for many withdrawals', () => {
  const shield = flow('shield', T, 1234567891);
  const exits = Array.from({ length: 50 }, (_, i) => flow('deshield', T + 60 * (i + 1), 1234567891));
  const links = scoreLinks([shield, ...exits]);
  assert.equal(links.length, 50);
  assert.equal(links[0].rivalExits, 49);
  assert.ok(links.every((link) => link.score < 0.2));
});

test('sources precede withdrawals, stay in the window and allow only fee-sized gaps', () => {
  assert.equal(scoreLinks([flow('deshield', T, 5e8), flow('shield', T + 60, 5e8)]).length, 0);
  assert.equal(scoreLinks([flow('shield', T, 5e8), flow('deshield', T + 8 * DAY, 5e8)]).length, 0);
  assert.equal(scoreLinks([flow('shield', T, 500012345), flow('deshield', T + 60, 5e8)]).length, 0);
  const [link] = scoreLinks([flow('shield', T, 500010000), flow('deshield', T + 60, 5e8)]);
  assert.deepEqual([link.gapZat, link.lagSeconds], [10000, 60]);
  // ZIP 2009 fees: 1,000 per logical action, so a two-action withdrawal is 2,000 short.
  const [zip2009] = scoreLinks([flow('shield', T, 500002000), flow('deshield', T + 60, 5e8)]);
  assert.equal(zip2009.gapZat, 2000);
  assert.equal(scoreLinks([flow('shield', T, 500002500), flow('deshield', T + 60, 5e8)]).length, 0);
});

test('reversed time turns a later deposit into the only possible match', () => {
  const flows = [flow('deshield', T, 7e8), flow('shield', T + 60, 7e8)];
  assert.equal(scoreLinks(flows).length, 0);
  assert.equal(scoreLinks(reverseTime(flows)).length, 1);
});

test('calibration keeps impossible matches under the limit and abstains when it cannot', () => {
  const at = (...scores) => scores.map((score) => ({ score }));
  assert.equal(calibrate(at(...Array(40).fill(9), 1, 1), at(1, 1, 1, 1), 0.05), 9);
  assert.equal(calibrate(at(3, 2), at(3, 2), 0.05), null);
  assert.equal(calibrate([], [], 0.05), null);
});

test('evaluation fits on older data, reports on newer data and refuses short history', () => {
  const flows = [];
  for (let day = 0; day < 90; day++) for (let i = 0; i < 10; i++) {
    const amount = 100000001 + (day * 10 + i) * 7919; const time = T + day * DAY + i * 600;
    flows.push(flow('shield', time, amount), flow('deshield', time + 120, amount));
  }
  const { tiers } = evaluate(flows, { now: T + 90 * DAY, days: 90 });
  assert.ok(tiers[0].heldOutLinks >= 140);
  assert.equal(tiers[0].heldOutImpossible, 0);
  assert.throws(() => evaluate(flows, { now: T, days: 60 }), /days=74/);
});
