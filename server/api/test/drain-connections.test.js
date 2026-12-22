'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');
const { drainConnections } = require('../drain-connections');

async function start(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

function get(server, agent, path = '/') {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.address()?.port ?? server.testPort, path, agent }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ body, connection: res.headers.connection }));
      res.on('error', reject);
    }).on('error', reject);
  });
}

function drain(server, options) {
  const started = Date.now();
  return new Promise((resolve) => drainConnections(server, () => resolve(Date.now() - started), options));
}

test('a request in progress finishes, then its kept-alive connection is closed', async () => {
  const server = await start((req, res) => setTimeout(() => res.end('done'), 300));
  const agent = new http.Agent({ keepAlive: true });
  const pending = get(server, agent);
  await delay(50);
  const elapsed = await drain(server, { closeAfterMs: 5_000 });
  assert.equal((await pending).body, 'done');
  assert.ok(elapsed >= 200 && elapsed < 2_000, `closed after ${elapsed} ms`);
  agent.destroy();
});

test('a proxy that keeps sending requests cannot hold the server open', async () => {
  const server = await start((req, res) => setTimeout(() => res.end('ok'), 20));
  const port = server.address().port;
  server.testPort = port;
  const agent = new http.Agent({ keepAlive: true, maxSockets: 4 });
  let running = true;
  const client = async () => {
    while (running) {
      await get(server, agent).catch(() => delay(5));
    }
  };
  const clients = Array.from({ length: 4 }, client);
  await delay(100);
  const elapsed = await drain(server, { closeAfterMs: 5_000 });
  running = false;
  await Promise.all(clients);
  assert.ok(elapsed < 2_000, `closed after ${elapsed} ms`);
  agent.destroy();
});

test('a request that never finishes is cut at the limit', async () => {
  const server = await start(() => {});
  const agent = new http.Agent({ keepAlive: true });
  const pending = get(server, agent).then(() => 'answered', () => 'cut');
  await delay(50);
  const elapsed = await drain(server, { closeAfterMs: 400 });
  assert.equal(await pending, 'cut');
  assert.ok(elapsed >= 350 && elapsed < 2_000, `closed after ${elapsed} ms`);
  agent.destroy();
});
