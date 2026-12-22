'use strict';

// Only V2 has a provisional price. V3 decisions use completed UTC days.
async function fillSignalPrices(db) {
  const { rows } = await db.query("SELECT to_regclass('trading_signals') IS NOT NULL AS present");
  if (!rows[0].present) return 0;
  const result = await db.query(`
    UPDATE trading_signals s SET price_usd = p.price_usd FROM zec_price_daily p
    WHERE p.date = s.signal_date AND s.price_usd IS NULL AND p.price_usd > 0`);
  return result.rowCount;
}

module.exports = { fillSignalPrices };
