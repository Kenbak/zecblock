'use strict';
// Bursts of equal withdrawals: several withdrawals of nearly the same amount
// close together, far more often than that amount normally occurs.
//
// Popular amounts repeat all the time, so each run of withdrawals is compared
// with the number of such runs expected from how often its amount was withdrawn
// in the whole window. The same rule on shuffled times measures how many bursts
// are coincidence. A burst does not show that one person made the withdrawals.

const RULE = {
  minAmountZat: 100_000_000,
  bucketZat: 100_000,
  maxGapSeconds: 3600,
  minCount: 3,
  // Measured on 90 days (2026-12-22): 123 bursts, about 3 of them by chance.
  maxExpected: 0.001,
};
// Withdrawals in one block still have some width in time.
const MIN_SPAN_SECONDS = 75;

const BURST_VERSION = '3.1';
const CURRENT_BURSTS = `evidence @> '{"model":"${BURST_VERSION}"}'`;

/** Probability of at least `count` events when `mean` are expected (Poisson). */
function atLeast(count, mean) {
  if (count <= 0) return 1;
  if (mean <= 0) return 0;
  let logFactorial = 0;
  for (let i = 2; i <= count; i++) logFactorial += Math.log(i);
  let term = Math.exp(-mean + count * Math.log(mean) - logFactorial);
  let sum = 0;
  for (let i = count + 1; term > 0 && (i < mean || term > sum * 1e-12); i++) {
    sum += term;
    term *= mean / i;
  }
  return Math.min(1, sum);
}

/** withdrawals: [{ time, amountZat, ... }]. Returns [{ members, seen, expected }]. */
function findBursts(withdrawals, windowSeconds, options = {}) {
  const rule = { ...RULE, ...options };
  const buckets = new Map();
  for (const withdrawal of withdrawals) {
    if (withdrawal.amountZat < rule.minAmountZat) continue;
    const key = Math.round(withdrawal.amountZat / rule.bucketZat);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(withdrawal);
  }
  const bursts = [];
  for (const bucket of buckets.values()) {
    if (bucket.length < rule.minCount) continue;
    bucket.sort((a, b) => a.time - b.time);
    for (let start = 0, i = 1; i <= bucket.length; i++) {
      if (i < bucket.length && bucket[i].time - bucket[i - 1].time <= rule.maxGapSeconds) continue;
      const members = bucket.slice(start, i);
      start = i;
      if (members.length < rule.minCount) continue;
      const span = Math.max(members[members.length - 1].time - members[0].time, MIN_SPAN_SECONDS);
      // Any withdrawal could start a run; the others then have to fall inside it.
      const expected = bucket.length * atLeast(members.length - 1, ((bucket.length - 1) * span) / windowSeconds);
      if (expected <= rule.maxExpected) bursts.push({ members, seen: bucket.length, expected });
    }
  }
  return bursts;
}

/** Average number of bursts when the same amounts happen at shuffled times. */
function burstsByChance(withdrawals, windowSeconds, { rounds = 10, random = Math.random, ...options } = {}) {
  const times = withdrawals.map((withdrawal) => withdrawal.time);
  let total = 0;
  for (let round = 0; round < rounds; round++) {
    for (let i = times.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [times[i], times[j]] = [times[j], times[i]];
    }
    total += findBursts(withdrawals.map((withdrawal, i) => ({ amountZat: withdrawal.amountZat, time: times[i] })), windowSeconds, options).length;
  }
  return total / rounds;
}

/** 70 at the publishing limit, two points more for each factor of ten rarer. */
const burstScore = (expected) => Math.min(99, Math.round(64 - 2 * Math.log10(Math.max(expected, 1e-30))));

module.exports = { RULE, BURST_VERSION, CURRENT_BURSTS, atLeast, findBursts, burstsByChance, burstScore };
