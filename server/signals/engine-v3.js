'use strict';

const RULE = 'v3.1-sma50';
const DAY = 86_400_000;
const utcDate = ms => new Date(ms).toISOString().slice(0, 10);
const shiftDate = (date, days) => utcDate(Date.parse(date) + days * DAY);

// zec_price_daily.price_usd is NUMERIC(12,4). Sum integer ten-thousandths
// so a flat series (including values like 0.1) always resolves to CASH.
function signal(rows, decisionDate) {
  if (rows.length !== 200) return null;
  let total = 0;
  let recent = 0;
  for (const [i, row] of rows.entries()) {
    const price = Number(row.price_usd);
    if (row.date !== shiftDate(decisionDate, i - 200) || !Number.isFinite(price) || price <= 0) return null;
    const units = Math.round(price * 10000);
    if (!Number.isSafeInteger(units) || units / 10000 !== price) return null;
    total += units;
    if (i >= 150) recent += units;
  }
  return { signal_price_usd: Number(rows[199].price_usd), sma50: recent / 500000, sma200: total / 2000000 };
}

function targets({ signal_price_usd, sma50, sma200 }) {
  const trend = mean => Number(signal_price_usd) > Number(mean) ? 'LONG' : 'CASH';
  return { [RULE]: trend(sma50), buy_and_hold: 'LONG', sma200: trend(sma200) };
}

// Returns and peak-to-trough losses are percentage points. Drawdowns are positive.
function verdict(rule, hold) {
  if (rule.fills < 6) return 'INCONCLUSIVE';
  // Compare gaps at 12 decimal places to remove binary noise at inclusive
  // boundaries (for example -0.2 vs 9.8). Strict outperformance uses raw net.
  const riskImprovement = Number((hold.drawdown - rule.drawdown).toFixed(12));
  const shortfall = Number((hold.net - rule.net).toFixed(12));
  if (rule.net > hold.net || (riskImprovement >= 15 && shortfall <= 10)) return 'KEEP';
  return 'RETIRE';
}

module.exports = { RULE, DAY, utcDate, shiftDate, signal, targets, verdict };
