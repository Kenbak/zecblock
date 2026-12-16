'use strict';

// NU8 final countdown: the block count runs down from a day out to the real
// remaining count while the track fills, then the head pulses and holds.
const { createCanvas } = require('canvas');
const cards = require('./zecblock-cards');
const { encodeGif } = require('./gif-encoder');

const { W, H, C, TONES } = cards;
const FPS = 15, RUN = 36, HOLD = 45;
const ease = t => 1 - (1 - t) ** 3;

async function renderCountdownGif(story, output, { ffmpeg = 'ffmpeg' } = {}) {
  const card = story.evidence?.card;
  if (card?.visual?.kind !== 'countdown' || !card.hero || !card.line) throw new Error('Story has no countdown card');
  cards.ensureFonts();
  cards.countdownModel(card.visual);
  const accent = TONES[card.tone] || C.gold;
  const base = createCanvas(W, H), b = base.getContext('2d');
  await cards.drawFrame(b, card.kicker, accent);
  cards.drawFooter(b, card.source, card.date);
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  const draw = frame => {
    ctx.drawImage(base, 0, 0);
    if (frame < RUN) cards.drawCountdown(ctx, card, accent, ease((frame + 1) / RUN), 0);
    else cards.drawCountdown(ctx, card, accent, 1, 0.5 - 0.5 * Math.cos(2 * Math.PI * (frame - RUN) / 15));
    return canvas.toBuffer('raw');
  };
  return encodeGif({ width: W, height: H, inputFps: FPS, count: RUN + HOLD, frame: draw, output, ffmpeg });
}

module.exports = { renderCountdownGif };
