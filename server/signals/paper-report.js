'use strict';

const { RULE, shiftDate, verdict } = require('./engine-v3');
const { performance } = require('./paper-ledger');
const { sendSignalReport } = require('../lib/signal-telegram');

const dayLabel = date => new Date(date).toLocaleDateString('en-GB', {
  timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric',
});
const heading = date => `ZEC · ${dayLabel(date)} · Simulated trading, no real money`;
const dollars = (value, maximumFractionDigits = 2) => Number(value).toLocaleString('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits,
});
const balance = a => `${dollars(a.equity)} (${a.net >= 0 ? '+' : ''}${a.net.toFixed(2)}%)`;

function report({ date, day, snapshot, quote, accounts, missed }) {
  const rule = accounts[RULE];
  const hold = accounts.buy_and_hold;
  const observation = dayLabel(shiftDate(date, -1));
  const lines = [heading(date), 'Rule: hold ZEC only when price is above its 50-day average.'];
  if (quote) {
    const price = Number(snapshot.signal_price_usd);
    const mean = Number(snapshot.sma50);
    // Do not display two identical rounded prices as one above the other.
    const digits = price !== mean && dollars(price) === dollars(mean) ? 7 : 2;
    const comparison = price > mean ? 'above' : price < mean ? 'below' : 'equal to';
    const action = rule.side === 'BUY' ? 'buy ZEC' : rule.side === 'SELL' ? 'sell ZEC' :
      price > mean ? 'keep holding ZEC' : 'stay in cash';
    lines.push(`Price ${dollars(price, digits)} (${observation} 00:00 UTC) is ${comparison} the average ${dollars(mean, digits)} → ${action}.`,
      `Marked at ${dollars(quote.price_usd)} (${quote.received_at.toISOString().slice(11, 16)} UTC).`);
  } else {
    lines.push(`No decision for the ${observation} observation. Positions unchanged. Values use the last available mark or starting cash.`);
  }
  lines.push(`Rule account: ${balance(rule)}`,
    `Just holding ZEC: ${balance(hold)} · 200-day rule: ${balance(accounts.sma200)}`,
    `Day ${day} of 365. Returns include costs. Coverage: ${day - missed}/${day} days.`);
  if (day === 1) lines.push('Each account starts with $10,000. The previous simulation is archived.');
  if (missed) lines.push(`Expired days: ${missed}.`);
  if (day === 90 || day === 180 || day === 365) {
    lines.push(`Day ${day} review: ${rule.fills} rule trades. Largest falls from peak: rule ${rule.drawdown.toFixed(2)}%, holding ${hold.drawdown.toFixed(2)}%.`,
      day === 365 ? `Final verdict: ${verdict(rule, hold)}.` : 'Check coverage and delivery. Keep the rule unchanged.');
  }
  return lines.join('\n');
}

async function queueReport(db, runId, date, day, snapshot, quote) {
  const accounts = await performance(db, runId, date);
  const { rows: [{ missed }] } = await db.query(`
    SELECT count(*)::int AS missed FROM paper_v3.paper_attempts
    WHERE run_id = $1 AND decision_date <= $2 AND status = 'MISSED_EXPIRED'`, [runId, date]);
  const text = report({ date, day, snapshot, quote, accounts, missed });
  await db.query(`INSERT INTO paper_v3.paper_notifications(run_id, decision_date, event, body)
    VALUES ($1, $2, 'REPORT', $3)`, [runId, date, text]);
}

async function alertOnce(db, runId, date, reason, send = sendSignalReport) {
  const text = `${heading(date)}\nNo decision for ${dayLabel(shiftDate(date, -1))} 00:00 UTC. ${reason} Positions unchanged.`;
  const claim = await db.query(`INSERT INTO paper_v3.paper_notifications(run_id, decision_date, event, body)
    VALUES ($1, $2, 'ALERT', $3) ON CONFLICT DO NOTHING`, [runId, date, text]);
  if (claim.rowCount) await send(text, { parseMode: null });
}

async function deliverReports(db, runId, send = sendSignalReport) {
  const { rows } = await db.query(`
    SELECT r.decision_date::text AS date, r.body FROM paper_v3.paper_notifications r
    WHERE r.run_id = $1 AND r.event = 'REPORT' AND NOT EXISTS (
      SELECT FROM paper_v3.paper_notifications s WHERE s.run_id = r.run_id
        AND s.decision_date = r.decision_date AND s.event = 'SENT')
    ORDER BY r.decision_date`, [runId]);
  for (const row of rows) {
    await send(row.body, { parseMode: null });
    await db.query(`INSERT INTO paper_v3.paper_notifications(run_id, decision_date, event)
      VALUES ($1, $2, 'SENT')`, [runId, row.date]);
  }
}

module.exports = { report, queueReport, alertOnce, deliverReports };
