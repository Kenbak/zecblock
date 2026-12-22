'use strict';

/**
 * A signal is computed during its UTC day, before that day has a closing price.
 * Fill the price once zec_price_daily has it. Recorded prices never change here.
 */
async function fillSignalPrices(db) {
  let filled = 0;
  for (const [table, column] of [['trading_signals', 'signal_date'], ['trading_signals_v3', 'date']]) {
    const { rows } = await db.query('SELECT to_regclass($1) IS NOT NULL AS present', [table]);
    if (!rows[0].present) continue;
    const result = await db.query(`
      UPDATE ${table} s SET price_usd = p.price_usd FROM zec_price_daily p
      WHERE p.date = s.${column} AND s.price_usd IS NULL AND p.price_usd > 0`);
    filled += result.rowCount;
  }
  return filled;
}

module.exports = { fillSignalPrices };
