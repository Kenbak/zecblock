'use strict';
function nullableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function valuationRow(r) {
  return {
    date: r.date,
    priceUsd: nullableNumber(r.price_usd), realizedPrice: nullableNumber(r.realized_price),
    mvrv: nullableNumber(r.mvrv), sopr: nullableNumber(r.sopr),
    soprSource: nullableNumber(r.sopr) === null ? 'unavailable' : 'transparent_spends',
    transparentMethod: r.transparent_method || 'legacy_unverified',
    shieldedMethod: 'modeled_pool_flow_basis',
    computedAt: r.computed_at || null,
    shieldedCostBasisRatio: nullableNumber(r.shielded_sopr), nupl: nullableNumber(r.nupl),
    marketCapUsd: nullableNumber(r.market_cap_usd), realizedCapUsd: nullableNumber(r.realized_cap_usd),
    transparentRealizedCapUsd: nullableNumber(r.transparent_realized_cap_usd), shieldedRealizedCapUsd: nullableNumber(r.shielded_realized_cap_usd),
  };
}
const REVIVED_KEYS = [
  ['revived1_2y', 'revived_1_2y_zat'], ['revived2_3y', 'revived_2_3y_zat'],
  ['revived3_5y', 'revived_3_5y_zat'], ['revivedGt5y', 'revived_gt_5y_zat'],
];
const zecFromZat = zat => Number(`${zat / 100000000n}.${(zat % 100000000n).toString().padStart(8, '0')}`);
// Revived supply in ZEC: transparent outputs spent at least 365 days after
// creation, by age. A day is either fully computed or entirely null (not
// computed yet); null is never reported as zero.
function revivedFields(r) {
  const values = REVIVED_KEYS.map(([, column]) => r[column]);
  if (!values.every(v => typeof v === 'string' && /^\d+$/.test(v))) {
    return Object.fromEntries([...REVIVED_KEYS.map(([key]) => [key, null]), ['revived', null]]);
  }
  const zats = values.map(BigInt);
  return Object.fromEntries([
    ...REVIVED_KEYS.map(([key], i) => [key, zecFromZat(zats[i])]),
    ['revived', zecFromZat(zats.reduce((a, b) => a + b, 0n))],
  ]);
}
function dormancyRow(r) {
  return {
    date: r.date,
    cdd: nullableNumber(r.cdd),
    avgDormancy: nullableNumber(r.avg_dormancy_days),
    spentCount: nullableNumber(r.spent_count),
    ...revivedFields(r),
  };
}
module.exports = { nullableNumber, valuationRow, dormancyRow };
