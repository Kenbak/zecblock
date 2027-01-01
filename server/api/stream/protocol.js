'use strict';

const { bech32m } = require('bech32');
const {
  isValidBase58CheckAddress, isValidPqAddress, texToTransparentAddress,
} = require('../lib/zcash-address');

const LIMITS = {
  addresses: 1_000,
  confirmations: 100,
  replayBlocks: 10_000,
  subscribesPerMinute: 20,
  connectionsPerClient: 5,
  // For everyone together: sized so the stream stays a small part of the API process.
  connections: 300,
  totalAddresses: 100_000,
};

class SubscribeError extends Error {
  constructor(code, detail) {
    super(detail);
    this.code = code;
  }
}

const TRANSPARENT = { mainnet: /^t[13]/, testnet: /^(tm|t2)/ };
const TEX = { mainnet: 'tex', testnet: 'textest' };
const PQ = { mainnet: 'tu1', testnet: 'tutest1' };

/** The address the chain index uses, or null when it cannot be watched on this network. */
function watchable(address, network) {
  if (typeof address !== 'string' || address.length > 256) return null;
  const net = network === 'mainnet' ? 'mainnet' : 'testnet';
  if (TRANSPARENT[net].test(address)) return isValidBase58CheckAddress(address) ? address : null;
  if (address.startsWith(PQ[net])) return isValidPqAddress(address) ? address : null;
  if (address.toLowerCase().startsWith(`${TEX[net]}1`)) {
    try {
      if (bech32m.decode(address, 256).prefix !== TEX[net]) return null;
    } catch { return null; }
    return texToTransparentAddress(address);
  }
  return null;
}

const isPq = address => address.startsWith('tu');

function parseCursor(value) {
  const match = typeof value === 'string' && /^(\d{1,10}):([0-9a-f]{64})$/.exec(value);
  if (!match) throw new SubscribeError('cursor-invalid', 'cursor must be a cursor this stream sent: height:hash.');
  return { height: Number(match[1]), hash: match[2] };
}

const cursorOf = block => `${block.height}:${block.hash}`;

/**
 * Never puts a rejected address in the error: only its position.
 * Checksums are checked in slices, so a long list never holds up other requests.
 */
async function parseSubscribe(message, network) {
  const { addresses = [], cursor = null, confirmations = 1 } = message;
  if (!Array.isArray(addresses)) throw new SubscribeError('addresses-invalid', 'addresses must be an array.');
  if (addresses.length > LIMITS.addresses) {
    throw new SubscribeError('too-many-addresses', `At most ${LIMITS.addresses} addresses per connection.`);
  }
  if (!Number.isInteger(confirmations) || confirmations < 1 || confirmations > LIMITS.confirmations) {
    throw new SubscribeError('confirmations-invalid', `confirmations must be a whole number from 1 to ${LIMITS.confirmations}.`);
  }
  const watched = new Set();
  for (const [index, address] of addresses.entries()) {
    if (index && index % 50 === 0) await new Promise(resolve => { setImmediate(resolve); });
    const resolved = watchable(address, network);
    if (!resolved) {
      throw new SubscribeError('address-invalid', `addresses[${index}] is not a transparent address on this network. Shielded addresses cannot be watched: their activity is private.`);
    }
    watched.add(resolved);
  }
  return { addresses: watched, cursor: cursor === null ? null : parseCursor(cursor), confirmations };
}

module.exports = { LIMITS, SubscribeError, watchable, isPq, parseCursor, cursorOf, parseSubscribe };
