const { networkName } = require('./network-features');

/**
 * Peer protocol version a node must advertise to follow the network's next or
 * current upgrade. NU8 values are the peer protocols Zakura sets for NU8:
 * 170210 on mainnet (Zakura v1.10.0 release prep, zakura#3011/#3013) and
 * 170200 on testnet (zakura#2956). NU7 used 170190 and 170180. Crosslink
 * keeps its NU6.3 reference.
 * A protocol version is self-reported and does not prove a node carries the
 * activation height, so callers describe it as advertised support.
 */
const REFERENCE_PROTOCOLS = {
  mainnet: { protocol: 170210, upgrade: 'NU8' },
  testnet: { protocol: 170200, upgrade: 'NU8' },
  'crosslink-testnet': { protocol: 170160, upgrade: 'NU6.3' },
};

function referenceProtocol(env = process.env) {
  return REFERENCE_PROTOCOLS[networkName(env)] || REFERENCE_PROTOCOLS.mainnet;
}

module.exports = { REFERENCE_PROTOCOLS, referenceProtocol };
