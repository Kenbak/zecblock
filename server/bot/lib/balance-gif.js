'use strict';

// Weekly exchange balance: the 90-day line draws in, then the last week lights
// up in its direction and the change appears beside the end dot, and holds.
const { createCanvas } = require('canvas');
const cards = require('./zecblock-cards');
const { encodeGif } = require('./gif-encoder');

const { W, H, C, TONES } = cards;
const FPS = 15, DRAW = 30, GLOW = 12, HOLD = 48;
const ease = t => 1 - (1 - t) ** 3;

async function renderBalanceGif(story, output, { ffmpeg = 'ffmpeg' } = {}) {
  const card = story.evidence?.card, v = card?.visual;
  if (v?.kind !== 'balance' || !card.hero || !card.line) throw new Error('Story has no balance card');
  cards.ensureFonts();
  cards.balanceModel(v);
  const accent = TONES[card.tone] || C.gold;
  const base = createCanvas(W, H), b = base.getContext('2d');
  await cards.drawFrame(b, card.kicker, accent);
  cards.drawCompactHeading(b, card, accent);
  cards.drawFooter(b, card.source, card.date);
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  const draw = frame => {
    ctx.drawImage(base, 0, 0);
    if (frame < DRAW) cards.drawBalance(ctx, v, ease((frame + 1) / DRAW), 0);
    else cards.drawBalance(ctx, v, 1, frame >= DRAW + GLOW ? 1 : ease((frame - DRAW + 1) / GLOW));
    return canvas.toBuffer('raw');
  };
  return encodeGif({ width: W, height: H, inputFps: FPS, count: DRAW + GLOW + HOLD, frame: draw, output, ffmpeg });
}

module.exports = { renderBalanceGif };
