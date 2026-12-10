const assert = require('node:assert/strict');
const test = require('node:test');
const { buildLabels } = require('../../scripts/add-mining-pool-labels');

test('labels each network only with its own pool addresses', () => {
  const mainnet = buildLabels('mainnet');
  const testnet = buildLabels('testnet');
  assert.ok(mainnet.every(r => /^t[13]/.test(r.address) && r.category === 'mining'));
  assert.ok(testnet.every(r => /^t[m2]/.test(r.address) && r.category === 'mining'));
  const label = (rows, address) => rows.find(r => r.address === address)?.label;
  assert.equal(label(mainnet, 't1SqwRAAdSig6dE4EBPLonAait219VmkUjP'), 'Foundry USA');
  assert.equal(label(mainnet, 't3UUFUHRgBMCfzeQk8omyeMjA6wZ2ekr1hQ'), 'Foundry USA');
  assert.equal(label(testnet, 'tmTwLU5Y855hfBZ25ZaWuTvcrqjrCMFAZR9'), 'Foundry USA');
  assert.equal(label(testnet, 'tmUiioWYnSpmCdViy8EoVfgyT171soTZksh'), 'Luxor');
  assert.equal(label(mainnet, 't1VpYecBW4UudbGcy4ufh61eWxQCoFaUrPs'), 'Flypool');
  assert.equal(label(mainnet, 't1YN48pMwyG4aszU411jKdY7MHyPpJB8jPq'), 'F2Pool');
});

test('never labels funding streams or unnamed miners as pools', () => {
  const all = [...buildLabels('mainnet'), ...buildLabels('testnet')];
  for (const address of ['t3cFfPt1Bcvgez9ZbMBFWeZsskxTkPzGCow', 't1MkHnkxVjNpNbCrSs3AJ8J7ZSp6NTYiUcG',
    't2HifwjUj9uyxr9bknR8LFuQbc98c3vkXtu', 't1K79TgQbqu74d6rBmsMu2oFEXEwAmdYiT7', 't1fpcZ2Dbwn4oj35oWBTUhtmUciSq7HG7LU']) {
    assert.equal(all.some(r => r.address === address), false, address);
  }
});
