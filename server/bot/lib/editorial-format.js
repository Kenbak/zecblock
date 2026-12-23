'use strict';

// Shared wording helpers for bot copy and cards. Every rounding direction is
// chosen so a displayed figure never overstates the underlying value.
const number = (n, digits = 0) => n.toLocaleString('en-US', { maximumFractionDigits: digits });
// toPrecision removes binary noise first: 512.05 * 100 is 51204.999… in floats.
const floorTo = (n, digits) => Math.floor(Number((n * 10 ** digits).toPrecision(12))) / 10 ** digits;

// Truncated to cents of a ZEC with integer zatoshi arithmetic; whole amounts drop the ".00".
function zecText(zat) {
  const zec = Math.floor(Number(zat) / 1e6) / 100;
  return zec.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(zec) ? 0 : 2, maximumFractionDigits: 2 });
}

// Round-number levels read as written: 4M, 4.25M, 250K.
const levelText = zec => zecShort(zec).replace(/(\.\d*?)0+([MK])$/, '$1$2').replace(/\.([MK])$/, '$1');

// Pool balances: 3,999,999 ZEC must read 3.99M, never 4.00M.
function zecShort(zec) {
  if (zec >= 1e6) return `${floorTo(zec / 1e6, 2).toFixed(2)}M`;
  if (zec >= 1e3) return `${floorTo(zec / 1e3, 1).toFixed(1)}K`;
  return number(floorTo(zec, 2), 2);
}

// Coin amounts on swap cards: at most four significant digits, floored, then
// K/M/B, so a label stays short whatever the size (25, 1,810, 18.1K, 250.4K).
function amountShort(n) {
  if (!(Number.isFinite(n) && n > 0)) return null;
  const trim = s => s.includes('.') ? s.replace(/\.?0+$/, '') : s;
  const scaled = (v, suffix) => {
    const digits = Math.max(0, 4 - String(Math.floor(v)).length);
    return `${trim(floorTo(v, digits).toFixed(digits))}${suffix}`;
  };
  if (n >= 1e9) return scaled(n / 1e9, 'B');
  if (n >= 1e6) return scaled(n / 1e6, 'M');
  if (n >= 1e4) return scaled(n / 1e3, 'K');
  if (n >= 1000) return number(Math.floor(n));
  if (n >= 1) return scaled(n, '');
  // Below one: four significant digits, so 0.04123 BTC is not shown as 0.
  const digits = Math.min(8, 3 - Math.floor(Math.log10(n)));
  return trim(floorTo(n, digits).toFixed(digits));
}

// Provider token names as people say them. NEAR reports `BTC(OMNI)`, `USDT0`;
// THORChain and Maya report `CHAIN.SYMBOL-CONTRACT`.
const TOKEN_ALIASES = { USDT0: 'USDT', CBBTC: 'cbBTC', WNEAR: 'NEAR', USDCX: 'USDCx', WETH: 'WETH', WBTC: 'WBTC' };
const STABLECOINS = new Set(['USDT', 'USDC', 'USDCx', 'DAI', 'USDG', 'USDS', 'USDE', 'PYUSD', 'FDUSD', 'TUSD', 'USD1', 'RLUSD']);
function tokenSymbol(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  // `CHAIN.SYMBOL-CONTRACT`; THORChain/Maya synth, trade and secured forms
  // (`ZEC/ZEC`, `BTC~BTC`, `ZEC-ZEC`) put the symbol after the separator too.
  const sep = s.search(/[./~]/);
  if (sep >= 0) s = s.slice(sep + 1);
  s = s.split('-')[0].replace(/\(.*\)$/, '').trim();
  const up = s.toUpperCase();
  s = TOKEN_ALIASES[up] || up;
  return /^[A-Za-z0-9]{1,7}$/.test(s) ? s : null;
}
const isStablecoin = symbol => STABLECOINS.has(symbol);

function usdShort(usd) {
  if (usd >= 1e9) return `$${floorTo(usd / 1e9, 2).toFixed(2)}B`;
  if (usd >= 1e6) return `$${floorTo(usd / 1e6, 2).toFixed(2)}M`;
  if (usd >= 1e3) return `$${number(Math.floor(usd / 1e3))}K`;
  return `$${number(Math.floor(usd))}`;
}

// Percentile tails round up so "top x%" never claims more rarity than measured.
function tailText(pct) {
  return String(Math.max(0.01, Math.ceil(pct * 100) / 100));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dayText(date) {
  const [, m, d] = date.slice(0, 10).split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}
const dayYear = date => `${dayText(date)}, ${date.slice(0, 4)}`;
function rangeText(start, endInclusive) {
  return start.slice(5, 7) === endInclusive.slice(5, 7)
    ? `${dayText(start)} – ${Number(endInclusive.slice(8, 10))}, ${endInclusive.slice(0, 4)}`
    : `${dayText(start)} – ${dayText(endInclusive)}, ${endInclusive.slice(0, 4)}`;
}
function timeText(seconds) {
  if (!Number.isFinite(seconds)) return null;
  const iso = new Date(seconds * 1000).toISOString();
  return `${dayYear(iso)} · ${iso.slice(11, 16)} UTC`;
}

const CHAINS = {
  zec: 'Zcash', eth: 'Ethereum', btc: 'Bitcoin', sol: 'Solana', near: 'NEAR', base: 'Base', arb: 'Arbitrum',
  op: 'Optimism', pol: 'Polygon', bsc: 'BNB Chain', avax: 'Avalanche', tron: 'Tron', trx: 'Tron', doge: 'Dogecoin',
  ltc: 'Litecoin', bch: 'Bitcoin Cash', xrp: 'XRP Ledger', ton: 'TON', sui: 'Sui', aptos: 'Aptos', cardano: 'Cardano',
  stellar: 'Stellar', starknet: 'Starknet', gnosis: 'Gnosis', bera: 'Berachain',
  dash: 'Dash', kuji: 'Kujira', gaia: 'Cosmos Hub', xrd: 'Radix', maya: 'MAYAChain', thor: 'THORChain',
};
// Venues are the protocols that executed a swap, distinct from the chains it crossed.
const VENUES = { near: 'NEAR Intents', maya: 'Maya', thorchain: 'THORChain' };
const chainName = code => CHAINS[code.toLowerCase()] || code.toUpperCase();

const POOLS = Object.fromEntries(require('../../lib/pools').POOLS.filter(pool => pool.publicFlows).map(pool => [pool.id, pool.label]));
const ORDINALS = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const shortTxid = txid => `${txid.slice(0, 8)}…${txid.slice(-4)}`;
const signedPct = pct => `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%`;

module.exports = { number, floorTo, zecText, zecShort, levelText, usdShort, amountShort, tokenSymbol, isStablecoin, tailText, dayText, dayYear, rangeText, timeText,
  chainName, VENUES, POOLS, ORDINALS, WORDS, shortTxid, signedPct };
