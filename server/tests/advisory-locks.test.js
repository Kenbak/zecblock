'use strict';
// Two jobs sharing an advisory lock id silently skip each other's runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
// The editorial and replay posts share a lock on purpose: only one may post at a time.
const SHARED = { 839307: ['bot/jobs/editorial.js', 'bot/jobs/replay.js'] };

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === 'tests' || entry.name === 'test') return [];
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : /\.js$/.test(entry.name) ? [full] : [];
  });
}

test('every job lock id belongs to one job', () => {
  const owners = new Map();
  for (const file of files(root)) {
    for (const [, id] of fs.readFileSync(file, 'utf8').matchAll(/\bconst \w*LOCK(?:_ID)? = (\d+)/g)) {
      owners.set(id, [...(owners.get(id) || []), path.relative(root, file)].sort());
    }
  }
  assert.ok(owners.size > 10, 'lock declarations were found');
  for (const [id, list] of owners) {
    if (list.length > 1) assert.deepEqual(list, SHARED[id], `advisory lock ${id} is shared`);
  }
});
