"use strict";
// Shield -> deshield linkage: the scorer behind /privacy-risks, the privacy API
// and the round-trip check on transaction pages.
//
// Each candidate is weighed against how often the same match would appear by
// coincidence: a rare exact amount minutes apart is strong evidence, a common
// amount days apart is none. The coincidence rate is then measured directly by
// running the same code on time-reversed flows, where a "source" appears after
// its withdrawal and so cannot be real. No ownership is ever observed; a link
// is a public-data inference.

const DAY = 86400;
const DEFAULTS = {
  minAmountZat: 100000,
  // Exact matches older than about three days are no more common than chance.
  windowSeconds: 7 * DAY,
  rateWindowSeconds: 30 * DAY,
  // shield minus withdrawal -> weight. Fee-sized gaps are real but far rarer.
  // 1,000 to 4,000 follow the ZIP 2009 standard (1,000 per logical action from
  // block 3,590,000); 5,000 to 20,000 the earlier 5,000. Measured 2026-12-23 as
  // forward minus time-reversed matches within 15 minutes, last 30 days:
  // 1,000 22-0, 2,000 21-0, 3,000 5-0, 4,000 20-5, 5,000 7-2, 10,000 65-1
  // (exact amounts 2,416-17). Before ZIP 2009, 1,000 to 4,000 had 1 match in all.
  gaps: [[0, 1], [1000, 0.02], [2000, 0.02], [3000, 0.005], [4000, 0.01], [5000, 0.02], [10000, 0.02], [15000, 0.005], [20000, 0.005]],
  linkPrior: 0.08,
  lagSoftening: 600,
};

// Published links need at least this score. Fitted on 30 days and checked on the
// next 30 (2026-12-22): 24 impossible matches against 2,084 real ones. Links just
// below it are about one third coincidence, so there is no lower tier.
const PUBLISH_SCORE = 0.976;

// Stored rows carry the version that wrote them. Rows from earlier scoring are
// never served; they stay until they expire.
const MODEL_VERSION = '3.1';
const CURRENT_MODEL = `evidence @> '{"model":"${MODEL_VERSION}"}'`;

function trailingZeros(amount) {
  let zeros = 0;
  while (amount > 0 && amount % 10 === 0) { amount /= 10; zeros++; }
  return zeros;
}
const digitCount = (amount) => String(amount).length;
const amountClass = (amount) => `${digitCount(amount)}:${trailingZeros(amount)}`;
// How many distinct amounts share a class: same digit count, same roundness.
function classSize(amount) {
  const digits = digitCount(amount) - trailingZeros(amount);
  return digits === 1 ? 9 : 81 * 10 ** (digits - 2);
}
function lowerBound(times, value) {
  let low = 0; let high = times.length;
  while (low < high) { const mid = (low + high) >> 1; if (times[mid] < value) low = mid + 1; else high = mid; }
  return low;
}
const countBetween = (times, from, to) => (times ? lowerBound(times, to) - lowerBound(times, from) : 0);

/**
 * flows: [{ txid, time, type: 'shield'|'deshield', amountZat, pool }]. Returns at most one link per withdrawal.
 * When flows hold only the amounts around one transaction, `classCounts` supplies
 * the 30-day number of deposits per amount class that the full set would show.
 */
function scoreLinks(flows, { classCounts = null, ...options } = {}) {
  const config = { ...DEFAULTS, ...options };
  const usable = flows.filter((flow) => flow.amountZat >= config.minAmountZat);
  const shields = usable.filter((flow) => flow.type === 'shield').sort((a, b) => a.time - b.time);
  const byAmount = new Map(); const byClass = new Map();
  for (const shield of shields) {
    if (!byAmount.has(shield.amountZat)) byAmount.set(shield.amountZat, { times: [], flows: [] });
    const entry = byAmount.get(shield.amountZat);
    entry.times.push(shield.time); entry.flows.push(shield);
    const key = amountClass(shield.amountZat);
    if (!byClass.has(key)) byClass.set(key, []);
    byClass.get(key).push(shield.time);
  }
  const lagNorm = Math.log((config.windowSeconds + config.lagSoftening) / config.lagSoftening);
  const candidates = [];
  const bySource = new Map(); const byExit = new Map();
  for (const exit of usable) {
    if (exit.type !== 'deshield') continue;
    for (const [gap, weight] of config.gaps) {
      const amount = exit.amountZat + gap;
      const entry = byAmount.get(amount);
      if (!entry) continue;
      const from = exit.time - config.rateWindowSeconds;
      const seen = countBetween(entry.times, from, exit.time);
      const key = amountClass(amount);
      const similar = classCounts ? classCounts.get(key) || 0 : countBetween(byClass.get(key), from, exit.time);
      const background = similar / classSize(amount);
      for (let i = lowerBound(entry.times, exit.time) - 1; i >= 0; i--) {
        const lag = exit.time - entry.times[i];
        if (lag > config.windowSeconds) break;
        if (entry.flows[i].txid === exit.txid) continue;
        // Leave the candidate out: it must not make its own amount look common.
        const chancePerSecond = Math.max(seen - 1 + background, 1e-4) / config.rateWindowSeconds;
        const evidence = (config.linkPrior * weight) / ((lag + config.lagSoftening) * lagNorm * chancePerSecond);
        const candidate = { source: entry.flows[i], exit, gapZat: gap, lagSeconds: lag, sameAmountSeen: seen, evidence };
        candidates.push(candidate);
        for (const [map, id] of [[bySource, candidate.source], [byExit, exit]]) {
          const sum = map.get(id) || { evidence: 0, count: 0 };
          sum.evidence += evidence; sum.count += 1; map.set(id, sum);
        }
      }
    }
  }
  const best = new Map();
  for (const candidate of candidates) {
    const source = bySource.get(candidate.source); const exit = byExit.get(candidate.exit);
    // Rivals on either side share the belief: one deposit cannot be the likely
    // source of hundreds of withdrawals.
    const total = 1 + source.evidence + exit.evidence - candidate.evidence;
    candidate.score = candidate.evidence / total;
    candidate.rivalShare = (source.evidence + exit.evidence - 2 * candidate.evidence) / total;
    candidate.rivalSources = exit.count - 1;
    candidate.rivalExits = source.count - 1;
    const current = best.get(candidate.exit);
    if (!current || candidate.score > current.score) best.set(candidate.exit, candidate);
  }
  return [...best.values()].map(({ evidence, ...link }) => link).sort((a, b) => b.score - a.score);
}

/** The same flows with time running backwards: every match found is a coincidence (or a re-shield). */
const reverseTime = (flows) => flows.map((flow) => ({ ...flow, time: -flow.time }));

/** Lowest score at which impossible matches stay at or below `maxChance` of real ones. */
function calibrate(links, impossible, maxChance) {
  const real = links.map((link) => link.score).sort((a, b) => b - a);
  const fake = impossible.map((link) => link.score).sort((a, b) => b - a);
  let threshold = null; let j = 0;
  for (let i = 0; i < real.length; i++) {
    if (real[i + 1] === real[i]) continue;
    while (j < fake.length && fake[j] >= real[i]) j++;
    if ((j + 1) / (i + 1) <= maxChance) threshold = real[i];
  }
  return threshold;
}

module.exports = { DEFAULTS, PUBLISH_SCORE, MODEL_VERSION, CURRENT_MODEL, scoreLinks, reverseTime, calibrate };
