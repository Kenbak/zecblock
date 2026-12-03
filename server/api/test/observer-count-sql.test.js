const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { observerCountSql } = require('../lib/orphan-race');

// block_capture_receipts is keyed (observer, hash). A count filtered only by
// hash cannot use that key and scanned every receipt once per listed orphan,
// which pushed /v1/uncles/observed?limit=200 past the 8 s v1 timeout.
test('observer counts probe the (observer, hash) key', () => {
  const sql = observerCountSql('c.hash');
  assert.match(sql, /br\.observer = bco\.observer AND br\.hash = c\.hash/);
  assert.throws(() => observerCountSql('c.hash; DROP'), /Invalid hash SQL column/);
});

test('routes never count receipts by hash alone', () => {
  for (const file of ['routes/reorgs.js', 'routes/blocks.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.doesNotMatch(source, /FROM block_capture_receipts br WHERE br\.hash =/, file);
  }
});
