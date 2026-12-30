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

const expirySource = /const unminedExpiry = [\s\S]*?\n};/.exec(worker)?.[0];
const unminedExpiry = new Function(`${expirySource} return unminedExpiry;`)();
const miss = (tip, unminedExpiryHeight) => ({ owner: null, used: at(tip), usedBase: at(90), fromRecent: { found: false, unminedExpiryHeight } });

test('an unmined transaction has expired only past its expiry block', () => {
  assert.deepEqual(unminedExpiry(miss(100, 100)), { height: 100, through: 100, expired: false });
  assert.deepEqual(unminedExpiry(miss(101, 100)), { height: 100, through: 101, expired: true });
});

test('no expiry is reported without a marker, a recent table, or for a mined transaction', () => {
  assert.equal(unminedExpiry(miss(101, undefined)), null);
  assert.equal(unminedExpiry({ owner: null, used: null, usedBase: at(90), fromRecent: null }), null);
  assert.equal(unminedExpiry({ ...miss(101, 100), owner: 'base' }), null);
  assert.equal(unminedExpiry(undefined), null);
});

test('a miss claims block coverage only when the block tables were queried', () => {
  assert.match(worker, /kind: isHeight \? 'block' : blockOutcome \? 'any' : 'transaction'/);
});
