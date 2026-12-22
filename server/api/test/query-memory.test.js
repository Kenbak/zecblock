'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { queryWithLargeJoinMemory } = require('../lib/query-memory');

test('the limit and the query go in one message without parameters', async () => {
  const calls = [];
  const rows = [{ count: '7' }];
  const pool = { query: async (...args) => { calls.push(args); return [{ command: 'SET', rows: [] }, { command: 'SELECT', rows }]; } };
  assert.deepEqual((await queryWithLargeJoinMemory(pool, 'SELECT 7 AS count')).rows, rows);
  assert.deepEqual(calls, [["SET LOCAL work_mem = '64MB'; SELECT 7 AS count"]]);
});

// The SQL cannot be parameterised, so the only values written into it are the
// route's own constants.
test('the transaction filter written into the count is fixed text', () => {
  const source = fs.readFileSync(path.join(__dirname, '../routes/transactions/tx-lists.js'), 'utf8');
  assert.match(source, /WHERE true \$\{typeCondition\}`, \[\], Date\.now, queryWithLargeJoinMemory/);
  const build = source.slice(source.indexOf("let typeCondition = ''"), source.indexOf('const total = pqCount'));
  assert.doesNotMatch(build, /req\./);
  assert.match(source, /PQ_FLOWS\.includes\(req\.query\.pq_flow\)/);
});
