'use strict';

// Custom chart windows as inclusive UTC calendar days (YYYY-MM-DD), matching
// the from/to contract of /api/pools/sources.

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const GENESIS_DAY = '2016-10-28';

class DayRangeError extends Error {
  // publicMessage is always one of the fixed strings below, safe to return to clients.
  constructor(message) { super(message); this.publicMessage = message; }
}

const validDate = (value) => {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
};

const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day, n) => utcDay(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);

/**
 * Parse from/to. Returns null when neither is given. `to` defaults to `latest`.
 * Result: { from, to, days, startS, endS } with endS exclusive (00:00 UTC after `to`).
 */
function parseDayRange(query, { latest, maxDays }) {
  const { from, to } = query;
  if (from === undefined && to === undefined) return null;
  if (from === undefined) throw new DayRangeError('from is required with to');
  if (!validDate(from)) throw new DayRangeError('from must be a UTC date (YYYY-MM-DD)');
  const last = to === undefined ? latest : to;
  if (!validDate(last)) throw new DayRangeError('to must be a UTC date (YYYY-MM-DD)');
  if (from > last) throw new DayRangeError('from must not be after to');
  if (from < GENESIS_DAY) throw new DayRangeError(`from must not be before ${GENESIS_DAY}`);
  if (last > latest) throw new DayRangeError(`to must not be after ${latest}`);
  const days = (Date.parse(last) - Date.parse(from)) / DAY_MS + 1;
  if (days > maxDays) throw new DayRangeError(`At most ${maxDays} days`);
  return { from, to: last, days, startS: Date.parse(from) / 1000, endS: Date.parse(last) / 1000 + 86_400 };
}

module.exports = { DayRangeError, GENESIS_DAY, addDays, parseDayRange, utcDay, validDate };
