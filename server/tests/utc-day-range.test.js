'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDayRange, DayRangeError } = require('../api/lib/utc-day-range');

const opts = { latest: '2026-12-26', maxDays: 366 };

test('absent from/to means no custom range', () => {
  assert.equal(parseDayRange({}, opts), null);
  assert.equal(parseDayRange({ period: '30d' }, opts), null);
});

test('a range is inclusive UTC days with an exclusive end timestamp', () => {
  assert.deepEqual(parseDayRange({ from: '2026-12-01', to: '2026-12-01' }, opts), {
    from: '2026-12-01', to: '2026-12-01', days: 1,
    startS: Date.parse('2026-12-01T00:00:00Z') / 1000, endS: Date.parse('2026-12-02T00:00:00Z') / 1000,
  });
  assert.equal(parseDayRange({ from: '2026-12-20' }, opts).to, '2026-12-26');
  assert.equal(parseDayRange({ from: '2025-12-26', to: '2026-12-26' }, opts).days, 366);
});

test('invalid, reversed, too long or out-of-bounds ranges are rejected', () => {
  const bad = [
    { to: '2026-12-01' },
    { from: '2026-02-30', to: '2026-03-01' },
    { from: '2026-13-01', to: '2026-13-02' },
    { from: '2026-12-01', to: '12/02/2026' },
    { from: ['2026-12-01', '2026-12-02'], to: '2026-12-03' },
    { from: '2026-12-10', to: '2026-12-01' },
    { from: '2016-10-27', to: '2016-11-01' },
    { from: '2026-12-01', to: '2026-12-27' },
    { from: '2025-12-25', to: '2026-12-26' },
  ];
  for (const query of bad) assert.throws(() => parseDayRange(query, opts), DayRangeError, JSON.stringify(query));
});
