'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readPostQuantumHistory } = require('../api/lib/post-quantum-history');

const pool = rows => ({ async query(sql) { assert.match(sql, /script_type = 'pq_bonsai'/); return { rows }; } });

test('builds an exact daily balance from Bonsai creations and spends', async () => {
  const rows = [
    { day: '2026-12-01', delta: '250000000' },
    { day: '2026-12-03', delta: '-100000000' },
    { day: '2026-12-04', delta: '900000000000000000' },
  ];
  const points = await readPostQuantumHistory(pool(rows), { startDate: '2026-12-02', today: new Date('2026-12-05T08:00:00Z') });
  assert.deepEqual(points, [
    { date: '2026-12-02', zat: '250000000' },
    { date: '2026-12-03', zat: '150000000' },
    // Exact zatoshis beyond Number's safe range stay exact.
    { date: '2026-12-04', zat: '900000000150000000' },
    { date: '2026-12-05', zat: '900000000150000000' },
  ]);
});

test('all history starts on the first Bonsai day', async () => {
  const points = await readPostQuantumHistory(pool([{ day: '2026-12-04', delta: '5' }]), { startDate: null, today: new Date('2026-12-05T00:00:00Z') });
  assert.deepEqual(points, [{ date: '2026-12-04', zat: '5' }, { date: '2026-12-05', zat: '5' }]);
});

test('a chain without Bonsai coins has no series', async () => {
  assert.deepEqual(await readPostQuantumHistory(pool([]), { startDate: '2026-12-01' }), []);
});
