'use strict';

/**
 * Writer for the quantum-exposure daily snapshot (migration 062), used only by
 * server/jobs/snapshot-quantum-exposure.js. The breakdown and the reader live
 * in server/api/lib/quantum-exposure.js; the public API never writes.
 */

const { readExposureBreakdown } = require('../api/lib/quantum-exposure');

/** Writes the current UTC day's snapshot from the breakdown at the tip. */
async function snapshotExposure(db, { now = Math.floor(Date.now() / 1000) } = {}) {
  const { rows: [tip] } = await db.query('SELECT MAX(height) AS h FROM blocks');
  if (tip?.h == null) throw new Error('no indexed blocks');
  const b = await readExposureBreakdown(db, { now });
  const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
  const day = new Date(now * 1000).toISOString().slice(0, 10);
  const row = {
    day,
    height: Number(tip.h),
    exposedZat: b.totalZat,
    addresses: sum(b.byEntity, (e) => e.addresses),
    outputs: sum(b.byEntity, (e) => e.outputs),
    exchangeZat: b.byEntity.find((e) => e.key === 'exchange').zat,
    idle5yZat: b.byIdle.find((e) => e.key === '5yPlus')?.zat ?? '0',
  };
  await db.query(`
    INSERT INTO quantum_exposure_daily (day, height, exposed_zat, exposed_addresses, exposed_outputs, exchange_zat, idle_5y_zat, breakdown, captured_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
    ON CONFLICT (day) DO UPDATE SET height = EXCLUDED.height, exposed_zat = EXCLUDED.exposed_zat,
      exposed_addresses = EXCLUDED.exposed_addresses, exposed_outputs = EXCLUDED.exposed_outputs,
      exchange_zat = EXCLUDED.exchange_zat, idle_5y_zat = EXCLUDED.idle_5y_zat, breakdown = EXCLUDED.breakdown,
      captured_at = now()`,
  [row.day, row.height, row.exposedZat, row.addresses, row.outputs, row.exchangeZat, row.idle5yZat, JSON.stringify({ ...b, height: row.height })]);
  return row;
}

module.exports = { snapshotExposure };
