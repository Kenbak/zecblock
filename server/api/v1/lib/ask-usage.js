'use strict';
// Daily Zift usage tally for the operator. One Redis hash per UTC day holds
// fixed counters only: admitted requests, AI and SQL work, provider calls and
// billed micro-USD. Nothing identifies a visitor, a question or a query.
// The quota counters it mirrors expire after 48 hours; this keeps 90 days so
// adoption can be measured. Recording is best effort and never blocks a request.
const KEY = 'ask:{mainnet}:usage:v1:';
const TTL = 90 * 86400;
const FIELDS = Object.freeze(['requests', 'ai', 'sql', 'calls', 'usd_micros']);
const dayOf = now => new Date(now).toISOString().slice(0, 10);

async function recordUsage(redis, field, amount = 1, now = Date.now()) {
  if (!FIELDS.includes(field) || !Number.isSafeInteger(amount) || amount <= 0) return;
  if (typeof redis?.hIncrBy !== 'function' || typeof redis?.expire !== 'function') return;
  const key = KEY + dayOf(now);
  try { await redis.hIncrBy(key, field, amount); await redis.expire(key, TTL); } catch { /* tally only */ }
}

function checkDay(day) {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(day) || dayOf(Date.parse(day)) !== day) throw Error('Invalid UTC day');
}

async function readUsage(redis, day) {
  checkDay(day);
  const raw = await redis.hGetAll(KEY + day), usage = { day };
  for (const field of FIELDS) {
    const value = raw?.[field];
    if (value !== undefined && !/^\d{1,15}$/.test(value)) throw Error('Invalid usage counts');
    usage[field] = value === undefined ? 0 : Number(value);
  }
  return usage;
}

function lastDays(count, now = Date.now()) {
  return Array.from({ length: count }, (_, i) => dayOf(now - (count - 1 - i) * 86400000));
}

module.exports = { KEY, TTL, FIELDS, recordUsage, readUsage, lastDays };
