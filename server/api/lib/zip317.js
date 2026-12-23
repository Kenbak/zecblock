'use strict';

// Wallet policy, not consensus. See lib/zcash-calendar.ts (zip2009-fee)
// and https://zips.z.cash/zip-2009. Other networks keep their prior policy.
const ZIP2009_HEIGHT = 3_590_000;
const LEGACY_FEE = 5_000;
const ZIP2009_FEE = 1_000;
const GRACE_ACTIONS = 2;
const PRIORITY_MULTIPLIER = 4;
const NODE_FEE = 400; // Zakura v1.11 zip317.rs MARGINAL_FEE

function marginalFee(network, height) {
  return network === 'mainnet' && height >= ZIP2009_HEIGHT ? ZIP2009_FEE : LEGACY_FEE;
}

// Use the mined height of each row, even within a single UTC day.
function marginalFeeSql(network) {
  return network === 'mainnet'
    ? `(CASE WHEN block_height >= ${ZIP2009_HEIGHT} THEN ${ZIP2009_FEE} ELSE ${LEGACY_FEE} END)`
    : String(LEGACY_FEE);
}

module.exports = {
  marginalFee, marginalFeeSql, LEGACY_FEE, ZIP2009_FEE, GRACE_ACTIONS, PRIORITY_MULTIPLIER, NODE_FEE,
};
