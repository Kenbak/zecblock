const test = require('node:test');
const assert = require('node:assert/strict');
const { referenceProtocol } = require('../api/lib/upgrade-protocol');

test('node readiness measures the NU8 peer protocol per network (Zakura v1.10.0)', () => {
  assert.deepEqual(referenceProtocol({ NETWORK: 'mainnet' }), { protocol: 170210, upgrade: 'NU8' });
  assert.deepEqual(referenceProtocol({ NETWORK: 'testnet' }), { protocol: 170200, upgrade: 'NU8' });
  assert.deepEqual(referenceProtocol({ NETWORK: 'crosslink' }), { protocol: 170160, upgrade: 'NU6.3' });
  // NU7-only nodes no longer count as ready.
  assert.ok(170190 < referenceProtocol({ NETWORK: 'mainnet' }).protocol);
  assert.ok(170180 < referenceProtocol({ NETWORK: 'testnet' }).protocol);
});
