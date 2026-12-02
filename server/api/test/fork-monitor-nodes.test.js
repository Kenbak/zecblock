const test = require('node:test');
const assert = require('node:assert/strict');
const { MAINNET_NODES, TESTNET_NODES } = require('../fork-monitor');

for (const [network, nodes] of [['mainnet', MAINNET_NODES], ['testnet', TESTNET_NODES]]) {
  test(`${network} monitored nodes have unique report identities and endpoints`, () => {
    const names = nodes.map((node) => node.name);
    assert.equal(new Set(names).size, names.length);
    const endpoints = nodes.map((node) => `${node.host}:${node.port}:${node.rpc ? 'rpc' : node.dashboard ? 'dashboard' : 'grpc'}`);
    assert.equal(new Set(endpoints).size, endpoints.length);
    for (const node of nodes) {
      assert.ok(node.host && Number.isInteger(node.port), `${node.name} needs a host and port`);
    }
  });
}

test('mainnet monitors the fastz.cash global endpoint', () => {
  assert.ok(MAINNET_NODES.some((node) => node.host === 'rpc.fastz.cash' && node.port === 443 && node.tls));
});
