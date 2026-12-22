# ZEC simulated trading

## V3 forward test

`v3.1-sma50` holds ZEC when yesterday's stored USD price is strictly above
its trailing 50-day mean. Otherwise it holds cash. The two comparisons are
`buy_and_hold` (always long) and `sma200` (the same rule with a 200-day mean).
This is a fixed 365-day simulation with no established trading advantage.
It places no real orders.

On UTC decision date D+1 the job reads exactly 200 consecutive positive,
finite `zec_price_daily` prices ending on D. The 50-day window uses the
last 50 of those rows. The stored dates stay unchanged. The convention for
this run is `utc_00_open`, so D's price represents D at 00:00 UTC, over
24 hours before the first scheduled decision. The job saves the observation
and means before requesting CoinGecko ZEC/USD spot. The raw provider time
must be present and between receipt minus ten minutes and receipt, inclusive.
Retries reuse the same saved inputs and accepted quote.

Each account starts with $10,000 cash. On a change of position it buys with
all available cash or sells all ZEC. Fees of 0.15% and slippage of 0.10% come
out of the deployed cash or gross sale proceeds. The first buy leaves $9,975
of equity. Each successful day marks all three accounts at the shared spot
price, including accounts that did not trade. Drawdown measures the largest
percentage drop from a previous peak, including the starting cash.

### Operation on the active mainnet primary

Apply [migration 066](../deploy/migrations/066_signals_v3_paper.sql) as the
job's database owner. The seven append-only tables live in `paper_v3`.
The original V3 and paper tables remain archived. Follow the
[installation steps](../deploy/README.md#v3-paper-trading) to replace the old
cron entry and install the timer. From the repository root, activate once:

```sh
node server/signals/paper-trade.js --activate
```

Activation starts the calendar on the current UTC date, or tomorrow if the
last scheduled retry has passed. Repeating activation preserves the original
run. The hourly job exits cleanly before activation. It runs from 00:45
through 23:45 UTC. Missing prices and invalid quotes record an `INCOMPLETE`
attempt. The last unsuccessful attempt expires the date as `MISSED_EXPIRED`.
After downtime, skipped dates also expire. Positions carry forward without a
fill or a new mark. The job never trades a past day.

A single transaction saves the three decisions, any fills, all daily values
and the plain-text Telegram report. Reports include coverage and expired
days. Reports are sent from 07:00 UTC. Later hourly runs retry reports
without a delivery receipt, even after day 365. Telegram acceptance and the
database receipt are separate operations. An interruption between them can
cause a repeat message. An unresolved decision failure at or after 08:00 UTC
can trigger one alert per date.

Days 90 and 180 include operational reviews. Day 365 ends the run. Review
reports use the last actual values if the review date expires. Fewer than six
SMA50 fills gives **INCONCLUSIVE**. Otherwise **KEEP** requires a higher net
return than buying and holding, or at least 15 percentage points less maximum
drawdown while trailing by at most 10 percentage points in return. All other
results give **RETIRE**.

## V2 on-chain signals

Private signal engine that computes buy/sell indicators from CipherScan's on-chain data.

## V2 Changes

- **Migration-neutral SVR**: Nets out Ironwood inflows against Orchard outflows to avoid false bearish signals from pool migrations
- **Cross-chain flow fixed**: Lowered minimum swap threshold (10→5), switched to USD-denominated volumes
- **6 new indicators**: Exchange deposit velocity, whale accumulation, mean reversion, miner-to-exchange ratio, fee pressure, network momentum
- **Regime detection**: Classifies market as BULL/BEAR/RANGE, adjusts indicator weights and suppresses contrarian signals in strong trends
- **Adaptive weights**: Rolling 90d correlation analysis rebalances indicator weights every 30 days
- **Confidence score**: 0-100% based on indicator concordance, volume, and regime clarity
- **Volume multiplier**: High-volume signals are amplified, low-volume dampened
- **Walk-forward validation**: Proper quant backtesting with Sharpe, drawdown, and out-of-sample split

## Indicators (12 signals)

| Indicator | Source | Logic |
|-----------|--------|-------|
| **SVR-7d** | `shielded_flows` | Migration-neutral shielding ratio (7d). >1 = accumulation |
| **SVR-30d** | `shielded_flows` | Same, 30d window (more stable) |
| **Pool Momentum** | `privacy_trends_daily` | 7d pool growth z-score vs 30d mean |
| **Miner→Exchange** | `miner_destination_daily` | % of miner output going to exchanges vs shielding |
| **Cross-chain Flow** | `cross_chain_swaps` | Net USD inflow/outflow normalized by volume |
| **Exchange Velocity** | `turnstile_daily` | Z-score of exchange deposit rate vs 30d baseline |
| **Whale Accumulation** | `addresses` | Net flow to/from transparent whale addresses |
| **Mean Reversion** | `zec_price_daily` | Price z-score from 60d SMA (contrarian) |
| **Fee Pressure** | `blocks` | Rising avg fee/tx = genuine demand |
| **Network Momentum** | `blocks` | 7d tx count vs 30d average |
| **Shielded TX Momentum** | `privacy_trends_daily` | Rising shielded % = bullish |
| **Volume Z-Score** | `zec_price_daily` | Confidence multiplier (not directional) |

## Signal Output

| Composite Score | Signal |
|----------------|--------|
| ≥ 50 | STRONG_BUY |
| ≥ 20 | BUY |
| -20 to 20 | HOLD |
| ≤ -20 | SELL |
| ≤ -50 | STRONG_SELL |

Plus: regime (BULL/BEAR/RANGE), confidence (0-100%), volume multiplier (0.5-1.5x).

Regime suppression: SELL signals are converted to HOLD in BULL regime (unless composite < -60). BUY signals are converted to HOLD in BEAR regime (unless composite > 60).

## Usage

```bash
# First run: backfill all historical signals
node server/signals/compute.js --backfill

# Compute for today (run via cron)
node server/signals/compute.js

# Compute for specific date
node server/signals/compute.js --date 2026-06-01

# Run full backtest (7-day forward returns + OOS split)
node server/signals/backtest.js

# Backtest with 14-day horizon
node server/signals/backtest.js --horizon 14

# Walk-forward analysis only
node server/signals/backtest.js --walk-forward

# Out-of-sample split only
node server/signals/backtest.js --oos

# Hourly price fetch (set up as cron)
node server/signals/fetch-hourly-price.js
```

## API (private, requires X-Service-Key)

```bash
# Latest signal + 7-day history
curl -H "X-Service-Key: $KEY" https://api.mainnet.cipherscan.app/api/signals/latest

# Full history (last 90 days)
curl -H "X-Service-Key: $KEY" https://api.mainnet.cipherscan.app/api/signals/history?days=90

# Performance stats per signal bucket
curl -H "X-Service-Key: $KEY" https://api.mainnet.cipherscan.app/api/signals/performance?horizon=7
```

## V2 cron setup

```
# Compute signal once per hour
0 * * * * cd /root/cipherscan/server/signals && node compute.js >> /var/log/signals.log 2>&1

# Daily Telegram notification
0 6 * * * cd /root/cipherscan/server/signals && node notify.js >> /var/log/signals-notify.log 2>&1
```

## Schema Additions (V2)

New columns on `trading_signals`:
- `exchange_velocity`, `whale_accumulation`, `mean_reversion`, `fee_pressure`, `network_momentum` (NUMERIC)
- `volume_multiplier` (NUMERIC)
- `regime` (TEXT: BULL/BEAR/RANGE)
- `confidence` (INTEGER: 0-100)
- `weights_used` (TEXT: JSON snapshot of weights applied)

New tables:
- `signal_weight_snapshots` — stores adaptive weight history
- `zec_price_hourly` — hourly price data for vol regime detection

## Backtesting Philosophy

- No look-ahead bias: each day's signal uses only data available on that day
- Walk-forward validation: train 6 months → predict 1 month → advance
- Out-of-sample split: first 60% train, last 40% test
- Sharpe ratio (annualized) as primary quality metric
- Max drawdown + recovery time
- Per-regime performance breakdown (BULL/BEAR/RANGE)
- Per-indicator Pearson correlation against forward returns
- Compounded equity curve (not sum of returns)
- Overfitting detection: Sharpe degradation > 50% = red flag
