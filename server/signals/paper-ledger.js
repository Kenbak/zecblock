'use strict';

const { RULE, targets } = require('./engine-v3');

// Called inside the settlement transaction. Preserve NUMERIC through all
// calculations. Charge both costs on cash deployed or gross sale proceeds.
async function markAccounts(db, runId, date, snapshot) {
  for (const [account, target] of Object.entries(targets(snapshot))) {
    const key = [runId, account, date];
    await db.query(`
      INSERT INTO paper_v3.paper_decisions(run_id, account_id, decision_date, signal_date, target)
      VALUES ($1, $2, $3::date, $3::date - 1, $4)`, [...key, target]);

    const equity = await db.query(`
      WITH position AS (
        SELECT q.price_usd, r.fee_rate, r.slippage_rate,
               coalesce(e.cash_usd, r.initial_usd) AS cash, coalesce(e.quantity_zec, 0) AS units
        FROM paper_v3.paper_runs r JOIN paper_v3.paper_quotes q USING (run_id)
        LEFT JOIN LATERAL (
          SELECT cash_usd, quantity_zec FROM paper_v3.paper_equity
          WHERE run_id = $1 AND account_id = $2 AND decision_date < $3
          ORDER BY decision_date DESC LIMIT 1
        ) e ON true
        WHERE r.run_id = $1 AND q.decision_date = $3
      ), trade AS (
        SELECT *, CASE WHEN $4 = 'LONG' AND units = 0 THEN 'BUY'
                       WHEN $4 = 'CASH' AND units > 0 THEN 'SELL' END AS side,
               cash + units * price_usd AS gross
        FROM position
      ), balances AS (
        SELECT *, round(gross * (1 - fee_rate - slippage_rate), 12) AS net
        FROM trade
      ), marked AS (
        SELECT *, CASE side WHEN 'BUY' THEN round(net::numeric(40,18) / price_usd, 18)
                            WHEN 'SELL' THEN 0 ELSE units END AS new_units,
                  CASE side WHEN 'BUY' THEN 0 WHEN 'SELL' THEN net ELSE cash END AS new_cash
        FROM balances
      ), fill AS (
        INSERT INTO paper_v3.paper_fills(run_id, account_id, decision_date, side, quantity_zec, fee_usd, slippage_usd)
        SELECT $1, $2, $3, side, abs(new_units - units), gross * fee_rate, gross * slippage_rate
        FROM marked WHERE side IS NOT NULL
      )
      INSERT INTO paper_v3.paper_equity(run_id, account_id, decision_date, cash_usd, quantity_zec, equity_usd)
      SELECT $1, $2, $3, new_cash, new_units,
             CASE WHEN side IS NULL THEN round(gross, 12) ELSE net END
      FROM marked`, [...key, target]);
    if (equity.rowCount !== 1) throw new Error('Expected one daily account value');
  }
}

// Include starting cash as a peak so day-one costs count towards drawdown.
// On an expired review day use the last actual mark. Never synthesize a quote.
async function performance(db, runId, date) {
  const { rows } = await db.query(`
    WITH marks AS (
      SELECT e.account_id, e.decision_date, e.equity_usd, r.initial_usd, f.side,
             greatest(r.initial_usd, max(e.equity_usd) OVER (
               PARTITION BY e.account_id ORDER BY e.decision_date)) AS peak
      FROM paper_v3.paper_equity e JOIN paper_v3.paper_runs r USING (run_id)
      LEFT JOIN paper_v3.paper_fills f USING (run_id, account_id, decision_date)
      WHERE e.run_id = $1 AND e.decision_date <= $2
    )
    SELECT DISTINCT ON (account_id) account_id, equity_usd, side,
           (equity_usd - initial_usd) * 100 / initial_usd AS net,
           max((peak - equity_usd) * 100 / peak) OVER (PARTITION BY account_id) AS drawdown,
           count(side) OVER (PARTITION BY account_id)::int AS fills
    FROM marks ORDER BY account_id, decision_date DESC`, [runId, date]);
  const accounts = {};
  for (const row of rows) {
    accounts[row.account_id] = {
      equity: Number(row.equity_usd), side: row.side, fills: row.fills,
      net: Number(row.net), drawdown: Number(row.drawdown),
    };
  }
  if (rows.length === 0) {
    for (const account of [RULE, 'buy_and_hold', 'sma200']) {
      accounts[account] = { equity: 10000, net: 0, drawdown: 0, fills: 0 };
    }
  }
  return accounts;
}

module.exports = { markAccounts, performance };
