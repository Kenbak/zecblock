import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// "Not found through block #H" must name the tables a search really queried.
const worker = readFileSync(new URL('../web/explorer-worker.js', import.meta.url), 'utf8');
const source = /const queriedTip = .*;/.exec(worker)?.[0];
const queriedTip = new Function(`${source} return queriedTip;`)();
const at = height => ({ info: { snapshotTip: height } });

test('a miss covers only as far as the lower of the queried tables', () => {
  assert.equal(queriedTip({ used: at(120), usedBase: at(100) }, { used: at(118), usedBase: at(90) }), 118);
});

test('without a recent table the base snapshot is the limit', () => {
  assert.equal(queriedTip({ used: null, usedBase: at(100) }, null), 100);
});

test('no miss reports the newest tip loaded since the search', () => {
  assert.doesNotMatch(worker, /type: 'notfound'[^}]*snapshotHeight: tip\(\)/);
});

test('a miss claims block coverage only when the block tables were queried', () => {
  assert.match(worker, /kind: isHeight \? 'block' : blockOutcome \? 'any' : 'transaction'/);
});
