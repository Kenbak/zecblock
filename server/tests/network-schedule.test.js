const test = require('node:test');
const assert = require('node:assert/strict');
const { networkSchedule, targetSeconds, targetSpacing, heightBefore, halvingIndex, halvingHeight } = require('../api/lib/network-schedule');
const info = (chain = 'main', nu7) => ({ chain, upgrades: { blossom: { name: 'Blossom', activationheight: chain === 'main' ? 653600 : 584000 }, ...(nu7 ? { nu7: { name: 'NU7', activationheight: nu7 } } : {}) } });
test('historical mainnet and testnet halving heights match the consensus clock', () => {
  assert.equal(halvingHeight(networkSchedule(info()), 1), 1046400);
  assert.equal(halvingHeight(networkSchedule(info()), 2), 2726400);
  assert.equal(halvingHeight(networkSchedule(info('test')), 1), 1116000);
  assert.equal(halvingHeight(networkSchedule(info('test')), 2), 2796000);
});
test('synthetic NU7 spacing transition preserves the halving era and extends block count', () => {
  const s = networkSchedule(info('main', 3600000)); // Test fixture, not an announced height.
  assert.equal(halvingIndex(s, 3599999), 2);
  assert.equal(halvingIndex(s, 3600000), 2);
  assert.equal(halvingHeight(s, 3), 3600000 + (4406400 - 3600000) * 3);
  assert.equal(targetSpacing(s, 3599999), 75);
  assert.equal(targetSpacing(s, 3600000), 25);
  assert.equal(targetSeconds(s, 3599999, 3600001), 100);
});
test('unknown networks, schedules and upgrades fail closed', () => {
  assert.equal(networkSchedule({}), null);
  assert.equal(networkSchedule(info('regtest')), null);
  const i = info(); i.upgrades.future = { name: 'NU10', activationheight: 9000000 };
  assert.equal(networkSchedule(i), null);
  assert.equal(networkSchedule(info('main', 1)), null);
});
test('heightBefore walks back across the NU7 spacing change', () => {
  const s = networkSchedule(info('main', 3600000)); // Test fixture, not an announced height.
  assert.equal(heightBefore(s, 3500000, 86400), 3500000 - 1152);
  assert.equal(heightBefore(s, 3700000, 86400), 3700000 - 3456);
  // 12h of 25s blocks (1,728) then 12h of 75s blocks (576).
  assert.equal(heightBefore(s, 3601728, 86400), 3600000 - 576);
  assert.equal(heightBefore(s, 1000, 10 ** 12), 0);
  assert.equal(heightBefore(null, 1000, 60), null);
});

test('NU8 is a known upgrade and keeps the 25-second spacing', () => {
  const i = info('main', 3600000); i.upgrades.nu8 = { name: 'NU8', activationheight: 3700000 }; // Test fixture heights.
  const s = networkSchedule(i);
  assert.ok(s);
  assert.equal(s.eras.length, 3);
  assert.equal(targetSpacing(s, 3700001), 25);
  assert.equal(s.nu8Height, 3700000);
  assert.equal(networkSchedule(info('main', 3600000)).nu8Height, null);
  const early = info('main', 3600000); early.upgrades.nu8 = { name: 'NU8', activationheight: 3500000 };
  assert.equal(networkSchedule(early).nu8Height, null, 'NU8 before NU7 is not reported');
});

test('NU9 is a known upgrade and keeps the 25-second spacing', () => {
  const withNu9 = (nu9, nu8 = 3700000) => {
    const i = info('main', 3600000); // Test fixture heights, none announced for NU9.
    if (nu8) i.upgrades.nu8 = { name: 'NU8', activationheight: nu8 };
    i.upgrades.nu9 = { name: 'NU9', activationheight: nu9 };
    return networkSchedule(i);
  };
  const before = info('main', 3600000); before.upgrades.nu8 = { name: 'NU8', activationheight: 3700000 };
  const s = withNu9(3800000);
  assert.equal(s.nu9Height, 3800000);
  assert.deepEqual(s.eras, networkSchedule(before).eras);
  assert.equal(targetSpacing(s, 3800001), 25);
  assert.equal(halvingHeight(s, 3), halvingHeight(networkSchedule(before), 3));
  assert.equal(networkSchedule(before).nu9Height, null);
  assert.equal(withNu9(3650000).nu9Height, null, 'NU9 before NU8 is not reported');
  assert.equal(withNu9(3800000, null).nu9Height, null, 'NU9 without NU8 is not reported');
});
