'use strict';

// Lockbox subsidy streams and value pools as the node reports them.
//
// Two lockboxes hold part of each block subsidy outside circulation:
// - the deferred development fund lockbox (ZIP 1015 / ZIP 2001), value pool
//   `lockbox`, 12% of the subsidy from NU6;
// - the Future Dev and Legal Defense Fund lockbox (ZIP 1018), value pool
//   `fdldf`, which receives the 8% Major Grants share from NU8.
// `getblocksubsidy.lockboxtotal` is their sum, so it must be split by stream
// before either lockbox is shown. Neither is part of the transparent pool.

const { supplyZat, subsidyZat } = require('./network-issuance');

const FDLDF_SPECIFICATION = 'https://zips.z.cash/zip-1018';

function isFdldfStream(stream) {
  const spec = typeof stream?.specification === 'string' ? stream.specification : '';
  const recipient = typeof stream?.recipient === 'string' ? stream.recipient : '';
  return /zip-1018\b/i.test(spec) || /legal defen[cs]e/i.test(recipient);
}

/** Exact zatoshis of one getblocksubsidy stream, or null. */
function streamZat(stream) {
  const fromZat = supplyZat(stream?.valueZat);
  if (fromZat !== null) return fromZat;
  return subsidyZat(stream?.value);
}

/**
 * Splits a getblocksubsidy response into the two lockbox shares, in zatoshis.
 * Returns nulls when the response does not prove the split: an unparseable
 * stream, a missing stream list with a non-zero total, or streams that do not
 * add up to `lockboxtotal`. Zero is returned only when the node reports zero.
 */
function lockboxSplitZat(subsidy) {
  const totalZat = subsidyZat(subsidy?.lockboxtotal);
  const unknown = { lockboxZat: totalZat, deferredZat: null, fdldfZat: null };
  if (totalZat === null) return { lockboxZat: null, deferredZat: null, fdldfZat: null };
  const streams = subsidy?.lockboxstreams;
  // Zakura omits an empty lockboxstreams list.
  if (streams === undefined || streams === null) {
    return totalZat === 0 ? { lockboxZat: 0, deferredZat: 0, fdldfZat: 0 } : unknown;
  }
  if (!Array.isArray(streams)) return unknown;
  let deferredZat = 0;
  let fdldfZat = 0;
  for (const stream of streams) {
    const zat = streamZat(stream);
    if (zat === null) return unknown;
    if (isFdldfStream(stream)) fdldfZat += zat;
    else deferredZat += zat;
  }
  if (deferredZat + fdldfZat !== totalZat) return unknown;
  return { lockboxZat: totalZat, deferredZat, fdldfZat };
}

/**
 * A getblockchaininfo value pool balance in zatoshis. Null when the node does
 * not report the pool (older releases have no `fdldf` entry) or the value is
 * invalid. Zakura reports `monitored: false` for any zero balance, so a
 * reported zero is a real zero, not an unmonitored pool.
 */
function valuePoolZat(valuePools, id) {
  if (!Array.isArray(valuePools)) return null;
  const entry = valuePools.find(p => p && p.id === id);
  return entry ? supplyZat(entry.chainValueZat) : null;
}

const zec = zat => (zat === null || zat === undefined ? null : zat / 1e8);

module.exports = { FDLDF_SPECIFICATION, isFdldfStream, lockboxSplitZat, valuePoolZat, zec };
