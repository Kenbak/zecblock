const assert = require('node:assert/strict');
const test = require('node:test');
const { getPoolName, getPoolTag, getPoolInfo } = require('../mining-pools');
const hex = text => Buffer.from(text).toString('hex');
const address = 't1Yw8NGbPDs7fgpxzJ8gzCgurAQ8GFQBkk2';
const tagged = '14f09fa6933a204d79736f6c6f706f6f6c2e636f6d';

test('attributes both MySoloPool example blocks and tag-only payouts', () => {
  for (const coinbase of [tagged, '04f09fa693', null]) {
    assert.equal(getPoolName(address, coinbase), 'MySoloPool');
  }
  assert.equal(getPoolTag(tagged), 'mysolopool');
  assert.equal(getPoolName(null, tagged), 'MySoloPool');
  assert.equal(getPoolInfo(null, tagged).url, 'https://zcash.mysolopool.com');
});

test('matches full byte-aligned tags without confusing Solopool or malformed hex', () => {
  for (const value of [null, '', 'zz', hex('solopool'), hex('solopool.org'),
    `0${tagged}`, `${tagged}0`, `0${tagged}0`, `${tagged}zz`]) {
    assert.equal(getPoolTag(value), null, String(value));
  }
  assert.equal(getPoolTag(tagged.toUpperCase()), 'mysolopool');
  assert.equal(getPoolTag(hex('Get Sluicey Yall sluicey.xyz')), 'sluicey');
  assert.equal(getPoolName('t1MKn34KBa8Xh4g8qU8psibBXvURafphVn7', tagged), 'ViaBTC');
});

test('does not treat funding streams as miners', () => {
  for (const funding of ['t3cFfPt1Bcvgez9ZbMBFWeZsskxTkPzGCow', 't2HifwjUj9uyxr9bknR8LFuQbc98c3vkXtu']) {
    assert.equal(getPoolInfo(funding).isFundingStream, true);
    assert.equal(getPoolName(funding), null);
    assert.equal(getPoolName(funding, tagged), 'MySoloPool');
  }
});

test('tag-only matches are coinbase-tag claims; payout addresses are proof', () => {
  const { getPoolAttribution, getAddressPoolName } = require('../mining-pools');
  const foundry = hex('Foundry Zcash Pool #PrivacyMatters');
  // Any miner can write a pool's tag: it names the pool but proves nothing.
  assert.deepEqual(getPoolAttribution('t1SpoofingMinerAddressxxxxxxxxxxxxx', foundry),
    { name: 'Foundry USA', attribution: 'coinbase-tag' });
  assert.equal(getAddressPoolName('t1SpoofingMinerAddressxxxxxxxxxxxxx'), null);
  assert.equal(getPoolInfo(null, foundry).attribution, 'coinbase-tag');
  // A known payout address wins over any tag.
  assert.deepEqual(getPoolAttribution('t1MKn34KBa8Xh4g8qU8psibBXvURafphVn7', foundry),
    { name: 'ViaBTC', attribution: 'payout-address' });
  assert.equal(getPoolInfo('t1MKn34KBa8Xh4g8qU8psibBXvURafphVn7').attribution, 'payout-address');
  assert.equal(getAddressPoolName('t1MKn34KBa8Xh4g8qU8psibBXvURafphVn7'), 'ViaBTC');
  assert.equal(getPoolAttribution(null, null), null);
});

test('current Major Grants and lockbox disbursement recipients are never miners', () => {
  const { getAddressPoolName } = require('../mining-pools');
  for (const recipient of ['t1MkHnkxVjNpNbCrSs3AJ8J7ZSp6NTYiUcG',
    't3ev37Q2uL1sfTsiJQJiWJoFzQpDhmnUwYo', 't2RnBRiqrN1nW4ecZs1Fj3WWjNdnSs4kiX8']) {
    assert.equal(getPoolInfo(recipient).isFundingStream, true);
    assert.equal(getPoolName(recipient), null);
    assert.equal(getAddressPoolName(recipient), null);
  }
});

test('both Luxor t3 payout addresses are payout-address matches', () => {
  const { getAddressPoolName } = require('../mining-pools');
  for (const address of ['t3QCnVBcbYLdSUtXt8WSDArZa3B5yU8xGne', 't3Zzv9DB7vHkpTUBHAf3KewPCqH8cqaaAui']) {
    assert.equal(getAddressPoolName(address), 'Luxor');
  }
});

test('attributes the shielded-payout TazMiner testnet tag', () => {
  // Zakura v7 coinbaseData of testnet block 4732690: "🌸: tazminer.com".
  const taz = 'f09f8cb83a2074617a6d696e65722e636f6d';
  assert.equal(Buffer.from(taz, 'hex').toString(), '🌸: tazminer.com');
  assert.equal(getPoolTag(taz), 'tazminer');
  assert.equal(getPoolName(null, taz), 'TazMiner');
  assert.equal(getPoolTag(hex('🌸: rotko')), null);
});
