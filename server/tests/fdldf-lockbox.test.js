'use strict';

// ZIP 1018 Future Dev and Legal Defense Fund (FDLDF) lockbox, mainnet NU8 at
// 3,685,000. The getblocksubsidy fixtures are the mainnet node's own answers;
// no indexed network has paid into FDLDF yet, so post-NU8 pool balances are
// constructed.

const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/nu8-fdldf-subsidy.json');
const { lockboxSplitZat, valuePoolZat, isFdldfStream } = require('../api/lib/lockbox-streams');
const { discoverNextHalving } = require('../api/routes/network-analytics');
const { extractZebraPoolSnapshot } = require('../api/routes/migration');

const subsidy = height => fixture.getblocksubsidy[String(height)];

test('before NU8 the whole lockbox total is the ZIP 1015 deferred lockbox and ZCG is a funding stream', () => {
  const before = subsidy(3684999);
  assert.deepEqual(lockboxSplitZat(before), { lockboxZat: 6249999, deferredZat: 6249999, fdldfZat: 0 });
  assert.equal(before.fundingstreams[0].valueZat, 4166666);
  assert.equal(before.fundingstreams[0].address, 't1MkHnkxVjNpNbCrSs3AJ8J7ZSp6NTYiUcG');
});

test('from NU8 the ZCG share moves to the FDLDF lockbox and lockboxtotal holds both lockboxes', () => {
  const at = subsidy(3685000);
  assert.deepEqual(at.fundingstreams, []);
  assert.deepEqual(lockboxSplitZat(at), { lockboxZat: 10416665, deferredZat: 6249999, fdldfZat: 4166666 });
  // The miner's share is unchanged across the boundary.
  assert.equal(at.miner, subsidy(3684999).miner);
  // Both lockboxes stop at the third halving; the node then omits lockboxstreams.
  assert.deepEqual(lockboxSplitZat(subsidy(6132389)), { lockboxZat: 10416665, deferredZat: 6249999, fdldfZat: 4166666 });
  assert.equal(subsidy(6132390).lockboxstreams, undefined);
  assert.deepEqual(lockboxSplitZat(subsidy(6132390)), { lockboxZat: 0, deferredZat: 0, fdldfZat: 0 });
});

test('an unproven lockbox split stays unknown, never zero', () => {
  const at = subsidy(3685000);
  const { lockboxstreams, ...withoutStreams } = at;
  assert.ok(lockboxstreams.length === 2);
  assert.deepEqual(lockboxSplitZat(withoutStreams), { lockboxZat: 10416665, deferredZat: null, fdldfZat: null });
  const mismatched = { ...at, lockboxstreams: [at.lockboxstreams[0]] };
  assert.deepEqual(lockboxSplitZat(mismatched), { lockboxZat: 10416665, deferredZat: null, fdldfZat: null });
  const bad = { ...at, lockboxstreams: [at.lockboxstreams[0], { ...at.lockboxstreams[1], valueZat: -1, value: 'x' }] };
  assert.equal(lockboxSplitZat(bad).fdldfZat, null);
  assert.deepEqual(lockboxSplitZat(null), { lockboxZat: null, deferredZat: null, fdldfZat: null });
  // Identified by its ZIP, or by name if a node changes the URL format.
  assert.equal(isFdldfStream({ specification: 'https://zips.z.cash/zip-1018' }), true);
  assert.equal(isFdldfStream({ recipient: 'Future Dev and Legal Defense Fund Lockbox', specification: '' }), true);
  assert.equal(isFdldfStream(at.lockboxstreams[0]), false);
});

test('halving response splits both lockboxes for now and after the halving', async () => {
  const info = { chain: fixture.valuePoolsBeforeNu8.chain, upgrades: fixture.valuePoolsBeforeNu8.upgrades };
  const rpc = async (method, [height]) => {
    assert.equal(method, 'getblocksubsidy');
    return height >= 6132390 ? subsidy(6132390) : height >= 3685000 ? subsidy(3685000) : subsidy(3684999);
  };
  const before = await discoverNextHalving(rpc, 3684999, info);
  assert.equal(before.halvingBlock, 6132390);
  assert.equal(before.fundingStreams, 0.04166666);
  assert.equal(before.deferredLockbox, 0.06249999);
  assert.equal(before.fdldfLockbox, 0);
  const after = await discoverNextHalving(rpc, 3685000, info);
  assert.equal(after.fundingStreams, 0);
  assert.equal(after.lockbox, 0.10416665);
  assert.equal(after.deferredLockbox, 0.06249999);
  assert.equal(after.fdldfLockbox, 0.04166666);
  assert.equal(after.nextFdldfLockbox, 0);
  assert.deepEqual(after.allocationsZat.current, { total: 52083333, miner: 41666668, founders: 0, fundingStreams: 0, lockbox: 10416665, deferredLockbox: 6249999, fdldfLockbox: 4166666 });
  assert.deepEqual(after.allocationsZat.next, { total: 26041666, miner: 26041666, founders: 0, fundingStreams: 0, lockbox: 0, deferredLockbox: 0, fdldfLockbox: 0 });
});

test('fdldf is its own value pool: zero before NU8, unknown when not reported', () => {
  const { valuePools } = fixture.valuePoolsBeforeNu8;
  assert.equal(valuePoolZat(valuePools, 'fdldf'), 0);
  assert.equal(valuePools.find(p => p.id === 'fdldf').monitored, false);
  assert.equal(valuePoolZat(fixture.valuePoolsWithoutFdldf.valuePools, 'fdldf'), null);
  assert.equal(valuePoolZat(fixture.valuePoolsAfterNu8Constructed.valuePools, 'fdldf'), 4166666);
});

test('migration pool snapshot never folds either lockbox into transparent', () => {
  for (const [label, pools, chainSupplyZat] of [
    ['before', fixture.valuePoolsBeforeNu8.valuePools, fixture.valuePoolsBeforeNu8.chainSupply.chainValueZat],
    ['after', fixture.valuePoolsAfterNu8Constructed.valuePools, fixture.valuePoolsAfterNu8Constructed.chainSupplyZat],
  ]) {
    const snap = extractZebraPoolSnapshot({ blocks: 3685001, valuePools: pools, chainSupply: { chainValueZat: chainSupplyZat } });
    const get = id => pools.find(p => p.id === id).chainValueZat;
    assert.equal(snap.transparentZat, get('transparent'), label);
    assert.equal(snap.deferredZat, get('lockbox'), label);
    assert.equal(snap.fdldfZat, get('fdldf'), label);
    assert.equal(snap.transparentZat + snap.shieldedTotalZat + snap.deferredZat + snap.fdldfZat, chainSupplyZat, label);
  }
  // Without the node's transparent entry, transparent is derived net of both lockboxes.
  const pools = fixture.valuePoolsAfterNu8Constructed.valuePools.filter(p => p.id !== 'transparent');
  const snap = extractZebraPoolSnapshot({ blocks: 3685001, valuePools: pools, chainSupply: { chainValueZat: fixture.valuePoolsAfterNu8Constructed.chainSupplyZat } });
  assert.equal(snap.transparentZat, fixture.valuePoolsAfterNu8Constructed.valuePools.find(p => p.id === 'transparent').chainValueZat);
});
