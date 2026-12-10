const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const crosslinkRouter = require('../api/routes/crosslink');

// Mainnet and testnet have no Crosslink finalizer tables. A tx page's 404 path
// used to get a 500 here; a missing table means no such finalizer.
async function getFinalizer(queryError) {
  const app = express();
  app.locals.pool = { query: async () => { throw queryError; } };
  app.use(crosslinkRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/finalizer/${'cd'.repeat(32)}`);
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
  }
}

test('finalizer lookup is 404 where the network has no Crosslink tables', async () => {
  const { status, body } = await getFinalizer(Object.assign(new Error('relation "finalizers" does not exist'), { code: '42P01' }));
  assert.equal(status, 404);
  assert.equal(body.success, false);
});

test('other database failures remain a 500', async () => {
  const { status } = await getFinalizer(Object.assign(new Error('connection terminated'), { code: '57P01' }));
  assert.equal(status, 500);
});
