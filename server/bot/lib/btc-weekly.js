'use strict';

// Weekly Bitcoin ↔ ZEC: NEAR Intents swaps between native BTC and ZEC over the
// last completed UTC week (Monday–Sunday), in exact satoshis. Inflow is BTC
// swapped into ZEC (source_amount), outflow is ZEC swapped into BTC
// (dest_amount); net = in − out. The card leads with the net, shows both
// sides, and puts the week against up to 11 earlier weeks.
//
// Visual: kept to the net (see Drawing below); both sides are in the text.
const { createCanvas } = require('canvas');
const cards = require('./zecblock-cards');
const f = require('./editorial-format');
const { encodeGif } = require('./gif-encoder');

const { W, H, PAD, C, TONES } = cards;
const MARK = '🟨', LINK = 'https://zecblock.com/crosschain';
const WEEKS = 12, MIN_WEEKS = 4, SAT = 100000000n;
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** `1234567890` sats → `12.3`, floored, never overstating; under 1 BTC keeps two decimals. */
function btcText(sats) {
  const abs = sats < 0n ? -sats : sats;
  const btc = Number(abs) / 1e8;
  const digits = btc < 1 ? 2 : 1;
  return f.number(f.floorTo(btc, digits), digits);
}
const signedBtc = sats => `${sats < 0n ? '−' : sats > 0n ? '+' : ''}${btcText(sats)}`;

/**
 * `weeks` are oldest → newest, the last one the reported week:
 * { start, inSats, outSats, inCount, outCount } with exact decimal sat strings.
 */
function btcWeeklyStory({ start, endExclusive, weeks, coinAge = null }) {
  const { candidate } = require('./editorial-policy');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '') || addDays(start, 7) !== endExclusive || new Date(`${start}T00:00:00Z`).getUTCDay() !== 1) return null;
  if (!Array.isArray(weeks) || weeks.length < MIN_WEEKS || weeks.length > WEEKS || weeks.at(-1).start !== start) return null;
  const rows = [];
  for (const [i, w] of weeks.entries()) {
    if (w.start !== addDays(start, 7 * (i - weeks.length + 1))) return null;
    if (![w.inSats, w.outSats].every(v => /^\d+$/.test(String(v)))) return null;
    if (![w.inCount, w.outCount].every(n => Number.isSafeInteger(Number(n)) && Number(n) >= 0)) return null;
    const inSats = BigInt(w.inSats), outSats = BigInt(w.outSats);
    rows.push({ start: w.start, inSats, outSats, net: inSats - outSats, inCount: Number(w.inCount), outCount: Number(w.outCount) });
  }
  const week = rows.at(-1);
  // Under a tenth of a BTC either way is no story.
  if (week.inSats + week.outSats < SAT / 10n || week.net === 0n) return null;
  const into = week.net > 0n;
  let streak = 0;
  for (let i = rows.length - 1; i >= 0 && rows[i].net !== 0n && (rows[i].net > 0n) === into; i--) streak++;
  const others = rows.slice(0, -1);
  const record = others.every(r => (into ? week.net > r.net : week.net < r.net));
  const ratio = into ? (week.outSats ? Number(week.inSats) / Number(week.outSats) : null) : (week.inSats ? Number(week.outSats) / Number(week.inSats) : null);
  const ratioText = ratio === null ? `no BTC swapped ${into ? 'out' : 'in'}` : `${f.floorTo(ratio, 1).toFixed(1)}× more ${into ? 'in than out' : 'out than in'}`;
  const dir = into ? 'inflow' : 'outflow';
  const qualifier = streak >= 2 && streak <= 10 ? `${f.ORDINALS[streak]} net-${dir} week in a row.`
    : record ? `Largest net ${dir} in ${rows.length} weeks.` : null;
  const range = f.rangeText(start, addDays(endExclusive, -1));
  const net = `${signedBtc(week.net)} BTC`;
  // Optional dormant-coins line (btc-coin-age.js). It is rarer than a streak,
  // so when both do not fit in 280 characters the streak leaves the text; if
  // the line still does not fit it is dropped from the text.
  const text = (q, line) => `${MARK} Bitcoin ↔ ZEC last week (${range}, UTC): ${net} net ${into ? 'into' : 'out of'} ZEC via NEAR Intents.\n\n`
    + `${btcText(week.inSats)} BTC swapped in, ${btcText(week.outSats)} BTC out (${ratioText}).${q ? ` ${q}` : ''}${line ? `\n\n${line}` : ''}\n\n${LINK}`;
  const ageLine = coinAge?.line || null;
  const content = [text(qualifier, ageLine), text(null, ageLine), text(qualifier, null)].find(c => c.length <= 280);
  const card = {
    kicker: 'Bitcoin ↔ ZEC · Last week', hero: signedBtc(week.net), unit: 'BTC', tone: into ? 'in' : 'out',
    // Old coins take the qualifier slot over a streak (the streak stays in the text when it fits).
    line: `net ${into ? 'from Bitcoin into ZEC' : 'from ZEC into Bitcoin'}.`, qualifier: coinAge?.cardLine || qualifier,
    source: 'zecblock.com/crosschain', date: range,
    visual: {
      kind: 'btcweekly',
      weeks: rows.map(r => ({ start: r.start, in: Number(r.inSats) / 1e8, out: Number(r.outSats) / 1e8, net: Number(r.net) / 1e8 })),
    },
  };
  return candidate('btc_weekly', `analysis:btc_weekly:${start}`, content, {
    period: { start, endExclusive }, weeks: rows.map(r => ({ start: r.start, inSats: r.inSats.toString(), outSats: r.outSats.toString(),
      netSats: r.net.toString(), inCount: r.inCount, outCount: r.outCount })),
    streak, record, card, ...(coinAge ? { coinAge: { ...coinAge, shown: content.includes(coinAge.line || '\u0000') } } : {}), attribution: 'near-intents', editorial: { topic: 'btc_flow', lens: 'weekly_pattern', significance: 58 } });
}

// ─── Drawing ────────────────────────────────────────────────────────────────
// One fact: the net. Coins with a single arrow in the net's direction, and one
// bar per week (up = into ZEC, down = out of ZEC). Earlier weeks are gray, the
// reported week is the accent. Both sides stay in the post text.

const COINS = { x1: W - PAD - 220, x2: W - PAD - 40, y: 168 };
const CHART = { left: PAD, right: W - PAD, top: 330, axis: 428, bottom: 526 };
const BAR = '#3A3F47';
const ease = t => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/** Scale cap: a net more than twice the next week's is drawn broken. */
function chartModel(v) {
  if (!Array.isArray(v?.weeks) || v.weeks.length < MIN_WEEKS || !v.weeks.every(w => Number.isFinite(w.net))) throw new Error('Unexpected BTC weekly card');
  const mags = v.weeks.map(w => Math.abs(w.net)).sort((a, b) => b - a);
  const cap = mags[0] > 2 * mags[1] && mags[1] > 0 ? mags[1] * 1.25 : mags[0] || 1;
  return { cap, broken: mags[0] > cap };
}

async function drawStatic(b, card) {
  const accent = TONES[card.tone] || C.gold;
  await cards.drawFrame(b, card.kicker, accent);
  cards.drawCompactHeading(b, card, accent);
  if (card.qualifier) { b.font = 'normal 19px GeistMono'; b.fillStyle = C.muted; b.fillText(card.qualifier, PAD, 292); }
  const into = card.tone !== 'out', { x1, x2, y } = COINS;
  // Left to right in the net's direction: BTC → ZEC, or ZEC → BTC.
  await cards.chainNode(b, into ? 'btc' : 'zec', x1, y, into ? C.border : C.gold, false);
  await cards.chainNode(b, into ? 'zec' : 'btc', x2, y, into ? C.gold : C.border, false);
  b.font = 'normal 17px GeistMono'; b.fillStyle = C.faint;
  const axisL = 'wk of ' + f.dayText(card.visual.weeks[0].start), lastL = 'last week';
  b.fillText(axisL, CHART.left, CHART.bottom + 22);
  b.fillText(lastL, CHART.right - b.measureText(lastL).width, CHART.bottom + 22);
  cards.drawFooter(b, card.source, card.date);
  return accent;
}

/** One frame. `t` grows the bars (0..1); `frame` moves the dot along the arrow. */
function drawFrame(ctx, card, model, { t = 1, frame = 0, period = 48 } = {}) {
  const v = card.visual, accent = TONES[card.tone] || C.gold, { x1, x2, y } = COINS;
  const a = x1 + 52, z = x2 - 62;
  ctx.fillStyle = C.muted;
  for (let x = a; x < z; x += 16) ctx.fillRect(x, y - 2, 6, 4);
  ctx.beginPath(); ctx.moveTo(x2 - 56, y - 8); ctx.lineTo(x2 - 56, y + 8); ctx.lineTo(x2 - 46, y); ctx.fill();
  const p = (frame % period) / period;
  ctx.fillStyle = accent; ctx.globalAlpha = Math.min(1, Math.min(p, 1 - p) * 6);
  ctx.beginPath(); ctx.arc(a + (z - a) * p, y, 6, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;

  const { left, right, axis, top } = CHART, n = v.weeks.length;
  const slot = (right - left) / n, bw = Math.min(48, slot * 0.6), half = axis - top;
  ctx.fillStyle = C.grid; ctx.fillRect(left, axis, right - left, 1);
  v.weeks.forEach((w, i) => {
    if (!w.net) return;
    const local = ease(t * 1.5 - (i / n) * 0.5), last = i === n - 1, up = w.net > 0;
    const full = Math.min(Math.abs(w.net), model.cap) / model.cap * half, hh = Math.max(2, full * local);
    const cx = left + slot * (i + 0.5);
    ctx.fillStyle = last ? accent : BAR;
    ctx.fillRect(cx - bw / 2, up ? axis - hh : axis + 1, bw, hh);
    if (Math.abs(w.net) > model.cap && local >= 1) {
      // Broken bar: a gap near its end and its true value beside it.
      const by = up ? axis - hh + 14 : axis + hh - 14;
      ctx.fillStyle = C.bg; ctx.fillRect(cx - bw / 2 - 2, by - 3, bw + 4, 6);
      ctx.font = 'normal 16px GeistMono'; ctx.fillStyle = last ? accent : C.muted;
      const label = `${w.net < 0 ? '−' : '+'}${btcShort(Math.abs(w.net))}`, lw = ctx.measureText(label).width;
      const lx = cx + bw / 2 + 8 + lw <= right ? cx + bw / 2 + 8 : cx - bw / 2 - 8 - lw;
      ctx.fillText(label, lx, by + 5);
    }
  });
}

function btcShort(x) {
  return `${x >= 100 ? f.number(Math.floor(x)) : f.number(f.floorTo(x, 1), 1)} BTC`;
}

const FPS = 15, GROW = 34, HOLD = 56;

async function renderBtcWeeklyGif(story, output, { ffmpeg = 'ffmpeg' } = {}) {
  const card = story.evidence?.card;
  if (card?.visual?.kind !== 'btcweekly' || !card.hero || !card.line) throw new Error('Story has no BTC weekly card');
  cards.ensureFonts();
  const model = chartModel(card.visual);
  const base = createCanvas(W, H), b = base.getContext('2d');
  await drawStatic(b, card);
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  const count = GROW + HOLD;
  const draw = frame => {
    ctx.drawImage(base, 0, 0);
    drawFrame(ctx, card, model, { t: frame / GROW, frame, period: count / 2 });
    return canvas.toBuffer('raw');
  };
  return encodeGif({ width: W, height: H, inputFps: FPS, count, frame: draw, output, ffmpeg });
}

/** The still card (GIF fallback): the last frame. */
async function drawBtcWeeklyStill(ctx, card) {
  await drawStatic(ctx, card);
  drawFrame(ctx, card, chartModel(card.visual), { frame: 0 });
}

module.exports = { btcWeeklyStory, renderBtcWeeklyGif, drawBtcWeeklyStill, chartModel, btcText, signedBtc, WEEKS };
