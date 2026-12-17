'use strict';

// NU8 (Bonsai post-quantum signatures) stories. The activation height comes
// from the serving node's upgrade schedule, never from an announcement.
// Post-quantum figures come from the same sources as /quantum: the canonical
// post-quantum flow summary and the unspent `pq_bonsai` outputs, in exact
// zatoshis. Builders are pure so each gate and sentence is testable.
const { candidate } = require('./editorial-policy');
const f = require('./editorial-format');
const { duration } = require('./nu7-stories');

const BASE = 'https://zecblock.com';
const MARK = '🟨';
const HOUR = 3600;
const DAY = 86400;

// "About a day" at NU8's 25-second spacing: 18 to 24 hours of blocks.
const COUNTDOWN_BLOCKS = { min: 2592, max: 3456 };
// Posting a stale "is live" or milestone after an outage would mislead.
const ACTIVATION_MAX_AGE = 12 * HOUR;
const MILESTONE_MAX_AGE = DAY;
// A block dated ahead of the clock (miner time drift) is tolerated this far.
const FUTURE_TOLERANCE = 2 * 3600;
const fresh = (timestamp, now) => { const age = nowSeconds(now) - timestamp; return age >= -FUTURE_TOLERANCE && age <= MILESTONE_MAX_AGE; };
const ACTIVATION_CONFIRMATIONS = 3;
// Final countdowns: 1,000 blocks (~7 h), ~5 h and ~1 h out at 25-second
// spacing. Each fires once, while the tip is within LEVEL_WINDOW blocks
// below its level (≈25 min, five 5-minute ticks), so a restart or outage
// never posts a stale count. Owner request 2026-12-16.
const FINAL_COUNTDOWN_LEVELS = [1000, 720, 144];
const LEVEL_WINDOW = 60;
const BLOCK_SECONDS = 25;
const SUPPLY_LEVELS_ZEC = [10, 100, 1_000, 10_000, 50_000, 100_000, 500_000, 1_000_000];
const TX_LEVELS = [100, 1_000, 10_000, 50_000, 100_000, 500_000, 1_000_000];
const ADDRESS_LEVELS = [100, 1_000, 10_000, 50_000, 100_000, 500_000, 1_000_000];
const BONSAI = 'Bonsai post-quantum signatures';

const iso = seconds => new Date(seconds * 1000).toISOString();
const hhmm = seconds => iso(seconds).slice(11, 16);
const nowSeconds = now => now.getTime() / 1000;
const zat = value => (/^\d+$/.test(String(value)) ? BigInt(value) : null);

function story(kind, key, content, evidence, { significance, eventAt }) {
  return candidate('nu8', key, content, { ...evidence, nu8Kind: kind, eventAt,
    editorial: { topic: `nu8:${kind}`, lens: kind, significance } }, significance);
}

/** About a day before activation, with self-reported node readiness once it refers to NU8. */
function countdownStory({ nu8Height, tip, readiness }) {
  const remaining = nu8Height - tip.height;
  if (!Number.isSafeInteger(remaining) || remaining < COUNTDOWN_BLOCKS.min || remaining > COUNTDOWN_BLOCKS.max) return null;
  const ready = readiness?.referenceUpgrade === 'NU8' && Number.isFinite(readiness.readinessPct) && readiness.totalActive > 0
    ? readiness : null;
  const readyLine = ready ? `\n\n${ready.readinessPct}% of observed nodes already advertise the NU8 protocol.` : '';
  const content = `${MARK} NU8 activates on Zcash in about a day.\n\nBlock #${f.number(nu8Height)} is ${f.number(remaining)} blocks away. `
    + `After it, transparent ZEC can be held under ${BONSAI}.${readyLine}\n\n${BASE}/quantum`;
  const card = { kicker: 'NU8 · Countdown', title: 'NU8 activates in about a day.', hero: f.number(remaining), unit: 'blocks', tone: 'gold',
    line: 'until NU8 activates.', qualifier: `At block #${f.number(nu8Height)}.`,
    source: 'zecblock.com/quantum', date: f.timeText(tip.timestamp),
    visual: ready ? { kind: 'bars', items: [
      { label: 'NU8-ready nodes', value: ready.latestCount, display: `${f.number(ready.latestCount)} (${ready.readinessPct}%)`, tone: 'gold' },
      { label: 'Other observed nodes', value: ready.totalActive - ready.latestCount, display: f.number(ready.totalActive - ready.latestCount), tone: 'muted' },
    ] } : null };
  return story('countdown', `nu8:countdown:${nu8Height}`, content,
    { nu8Height, tip, remaining, readiness: ready, card }, { significance: 85, eventAt: iso(tip.timestamp) });
}

/**
 * Final countdown at 1,000, 720 (~5 h) and 144 (~1 h) blocks out. The count
 * is the canonical tip's real distance; the time is that many 25-second
 * blocks, floored, and always "about".
 */
function finalCountdownStory({ nu8Height, tip, readiness }) {
  const remaining = nu8Height - tip.height;
  if (!Number.isSafeInteger(remaining) || remaining < 1) return null;
  const level = FINAL_COUNTDOWN_LEVELS.find(l => remaining <= l && remaining > l - LEVEL_WINDOW);
  if (!level) return null;
  const ready = readiness?.referenceUpgrade === 'NU8' && Number.isFinite(readiness.readinessPct) && readiness.totalActive > 0
    ? readiness : null;
  const eta = duration(remaining * BLOCK_SECONDS);
  const readyLine = ready ? `\n\n${ready.readinessPct}% of observed nodes already advertise the NU8 protocol.` : '';
  const text = line => `${MARK} Zcash's first post-quantum upgrade, NU8, activates in ${f.number(remaining)} block${remaining === 1 ? '' : 's'}, about ${eta}.\n\n`
    + `After block #${f.number(nu8Height)}, transparent ZEC can be held under ${BONSAI}.${line}\n\n${BASE}/quantum`;
  // The readiness line is the first thing to go if a post would pass 280 characters.
  const content = text(readyLine).length <= 280 ? text(readyLine) : text('');
  const card = { kicker: 'NU8 · Post-quantum countdown', title: `Zcash's first post-quantum upgrade activates in about ${eta}.`, hero: f.number(remaining), unit: remaining === 1 ? 'block' : 'blocks',
    tone: 'gold', line: 'until Zcash\'s first post-quantum upgrade.', qualifier: `About ${eta} · block #${f.number(nu8Height)}`,
    source: 'zecblock.com/quantum', date: f.timeText(tip.timestamp),
    visual: { kind: 'countdown', remaining, height: nu8Height, from: COUNTDOWN_BLOCKS.max, blockSeconds: BLOCK_SECONDS } };
  return story('countdown', `nu8:countdown:${nu8Height}:${level}`, content,
    { nu8Height, tip, remaining, level, readiness: ready, card }, { significance: 85, eventAt: iso(tip.timestamp) });
}

/** NU8 is live: the activation block, once buried, while it is still news. */
function activationStory({ nu8Height, block, tip, pool, now }) {
  const confirmations = tip.height - nu8Height + 1;
  if (!block || block.height !== nu8Height || confirmations < ACTIVATION_CONFIRMATIONS) return null;
  if (nowSeconds(now) - block.timestamp > ACTIVATION_MAX_AGE) return null;
  const minedBy = pool && pool !== 'Unknown' ? `, mined by ${pool}` : '';
  const content = `${MARK} Zcash's first post-quantum upgrade, NU8, is live.\n\nBlock #${f.number(nu8Height)} activated it at ${hhmm(block.timestamp)} UTC${minedBy}. `
    + `Transparent ZEC can now be held under ${BONSAI}.\n\n${BASE}/quantum`;
  const card = { kicker: 'Network upgrade · Post-quantum', title: 'Zcash\'s first post-quantum upgrade, NU8, is live.', hero: 'NU8', unit: null, tone: 'gold',
    line: 'Zcash\'s first post-quantum upgrade is live.', qualifier: `Activated at block #${f.number(nu8Height)}. Bonsai post-quantum signatures.`,
    source: 'zecblock.com/quantum', date: f.timeText(block.timestamp), visual: null };
  return story('activation', `nu8:activation:${nu8Height}`, content,
    { nu8Height, block, pool: pool || null, confirmations, card }, { significance: 100, eventAt: iso(block.timestamp) });
}

/** The first canonical block after activation carrying a post-quantum transaction. */
function firstTransactionStory({ nu8Height, activationTime, first, tip, now }) {
  if (!first || !(first.height >= nu8Height) || !(first.transactions > 0)) return null;
  if (tip.height - first.height + 1 < ACTIVATION_CONFIRMATIONS) return null;
  if (!fresh(first.timestamp, now)) return null;
  const after = first.timestamp - activationTime;
  if (!(after >= 0)) return null;
  const content = `${MARK} The first post-quantum transaction on Zcash mainnet has landed.\n\nBlock #${f.number(first.height)} carried it, `
    + `${duration(after)} after NU8 activated. It uses ${BONSAI}.\n\n${BASE}/block/${first.height}`;
  const card = { kicker: 'NU8 · First post-quantum transaction', title: 'First post-quantum transaction.', hero: `#${f.number(first.height)}`, unit: null, tone: 'gold',
    line: 'carried the first post-quantum transaction.', qualifier: `${duration(after)} after NU8 activated.`,
    source: `zecblock.com/block/${first.height}`, date: f.timeText(first.timestamp), visual: null };
  return story('first_tx', `nu8:first_tx:${nu8Height}`, content,
    { nu8Height, first, secondsAfterActivation: after, card }, { significance: 92, eventAt: iso(first.timestamp) });
}

/** The first 24 hours of NU8, once the flow summary covers them, with the current Bonsai supply. */
function firstDayStory({ nu8Height, activationTime, firstDay, supply, now }) {
  const end = activationTime + DAY;
  const age = nowSeconds(now) - end;
  if (age < 0 || age > DAY || !firstDay?.complete || !(firstDay.transactions > 0)) return null;
  const supplyZat = zat(supply?.zat);
  const held = supplyZat !== null && supplyZat > 0n
    ? ` Bonsai outputs now hold ${f.zecText(supplyZat.toString())} ZEC, as of block #${f.number(supply.height)}.` : '';
  const txText = `${f.number(firstDay.transactions)} post-quantum transaction${firstDay.transactions === 1 ? '' : 's'}`;
  const content = `${MARK} NU8's first 24 hours on Zcash: ${txText}.\n\n`
    + `Each one created or spent coins under ${BONSAI}.${held}\n\n${BASE}/quantum`;
  const card = { kicker: 'NU8 · First 24 hours', title: 'NU8’s first 24 hours.', hero: f.number(firstDay.transactions), unit: 'transactions', tone: 'gold',
    line: 'used Bonsai post-quantum signatures on NU8’s first day.', qualifier: held ? `${f.zecText(supplyZat.toString())} ZEC under Bonsai now.` : 'Bonsai post-quantum signatures.',
    source: 'zecblock.com/quantum', date: f.timeText(end), visual: null };
  return story('first_day', `nu8:first_day:${nu8Height}`, content,
    { nu8Height, activationTime, firstDay, supply: supply || null, card }, { significance: 88, eventAt: iso(end) });
}

/** Round ZEC levels of the unspent Bonsai supply. Current state, so it is dated at detection. */
function supplyMilestoneStory({ nu8Height, activationTime, supply, now }) {
  const value = zat(supply?.zat);
  if (value === null || !Number.isSafeInteger(supply.height) || supply.height < nu8Height) return null;
  const level = [...SUPPLY_LEVELS_ZEC].reverse().find(l => value >= BigInt(l) * 100_000_000n);
  if (!level) return null;
  const amount = f.zecText(value.toString());
  const since = activationTime ? ` NU8 activated ${duration(nowSeconds(now) - activationTime)} ago.` : '';
  const content = `${MARK} Milestone: over ${f.number(level)} ZEC is now held under ${BONSAI} on Zcash.\n\n`
    + `${amount} ZEC sits in ${f.number(supply.outputs)} Bonsai outputs at block #${f.number(supply.height)}.${since}\n\n${BASE}/quantum`;
  const card = { kicker: 'NU8 · Post-quantum supply', title: `${f.number(level)}+ ZEC under Bonsai.`, hero: `${f.number(level)}+`, unit: 'ZEC', tone: 'gold',
    line: 'held under Bonsai post-quantum signatures.', qualifier: `${amount} ZEC in ${f.number(supply.outputs)} outputs at block #${f.number(supply.height)}.`,
    source: 'zecblock.com/quantum', date: f.timeText(nowSeconds(now)), visual: null };
  return story('supply', `nu8:supply:${level}`, content,
    { nu8Height, level, supply, card }, { significance: 76, eventAt: now.toISOString() });
}

/** Round counts of post-quantum transactions since activation, at the block that crossed each. */
function transactionMilestoneStory({ nu8Height, activationTime, total, crossing, now }) {
  const level = [...TX_LEVELS].reverse().find(l => l <= total);
  if (!level || !crossing || crossing.level !== level || !(crossing.height >= nu8Height)) return null;
  if (!fresh(crossing.timestamp, now)) return null;
  const elapsed = crossing.timestamp - activationTime;
  if (!(elapsed >= 0)) return null;
  const content = `${MARK} Milestone: Zcash has recorded ${f.number(level)} post-quantum transactions since NU8.\n\n`
    + `Block #${f.number(crossing.height)} crossed it, ${duration(elapsed)} after activation. `
    + `Each one created or spent coins under ${BONSAI}.\n\n${BASE}/quantum`;
  const card = { kicker: 'NU8 · Post-quantum transactions', title: `${f.number(level)} post-quantum transactions.`, hero: f.number(level), unit: 'transactions', tone: 'gold',
    line: 'used Bonsai post-quantum signatures since NU8.', qualifier: `Crossed at block #${f.number(crossing.height)}, ${duration(elapsed)} in.`,
    source: 'zecblock.com/quantum', date: f.timeText(crossing.timestamp), visual: null };
  return story('transactions', `nu8:transactions:${level}`, content,
    { nu8Height, level, total, crossing, card }, { significance: 72, eventAt: iso(crossing.timestamp) });
}

/** Round counts of distinct addresses holding unspent Bonsai outputs. Current state, dated at detection. */
function addressMilestoneStory({ nu8Height, supply, now }) {
  const count = supply?.addresses;
  if (!Number.isSafeInteger(count) || !Number.isSafeInteger(supply.height) || supply.height < nu8Height) return null;
  const level = [...ADDRESS_LEVELS].reverse().find(l => l <= count);
  if (!level) return null;
  const value = zat(supply.zat);
  const held = value !== null && value > 0n ? ` Together they hold ${f.zecText(value.toString())} ZEC.` : '';
  const content = `${MARK} Milestone: over ${f.number(level)} Zcash addresses now hold ZEC under ${BONSAI}.\n\n`
    + `${f.number(count)} addresses had unspent Bonsai outputs at block #${f.number(supply.height)}.${held}\n\n${BASE}/quantum`;
  const card = { kicker: 'NU8 · Post-quantum addresses', title: `${f.number(level)}+ Bonsai addresses.`, hero: `${f.number(level)}+`, unit: 'addresses', tone: 'gold',
    line: 'hold ZEC under Bonsai post-quantum signatures.', qualifier: `${f.number(count)} addresses at block #${f.number(supply.height)}.`,
    source: 'zecblock.com/quantum', date: f.timeText(nowSeconds(now)), visual: null };
  return story('addresses', `nu8:addresses:${level}`, content,
    { nu8Height, level, supply, card }, { significance: 70, eventAt: now.toISOString() });
}

module.exports = { countdownStory, finalCountdownStory, FINAL_COUNTDOWN_LEVELS, LEVEL_WINDOW, activationStory, firstTransactionStory, firstDayStory, supplyMilestoneStory, transactionMilestoneStory,
  addressMilestoneStory, COUNTDOWN_BLOCKS, SUPPLY_LEVELS_ZEC, TX_LEVELS, ADDRESS_LEVELS };
