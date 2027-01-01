'use strict';

// Runs the real connection handler from server.js with its collaborators
// replaced, so the test needs no database, Redis or node.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
const start = source.indexOf("wss.on('connection', async (ws, req) => {");
const end = source.indexOf('\n});\n', start) + '\n});\n'.length;
assert.ok(start > 0 && end > start, 'connection handler found in server.js');

function setup({ rateLimit, service = true }) {
  const subscribed = new Set();
  const clients = new Set();
  const wss = new EventEmitter();
  const scope = {
    wss,
    clients,
    WebSocket: { OPEN: 1 },
    webSocketClientKey: () => '192.0.2.1',
    checkWebSocketRateLimit: () => rateLimit,
    isKnownServiceKey: () => service,
    SERVICE_API_KEYS: [],
    wsOpenByClient: new Map(),
    WS_MAX_CONNECTIONS_PER_CLIENT: 20,
    rawMempoolTracker: {
      subscribe: ws => { ws.subscriptions.add('raw_mempool'); subscribed.add(ws); return true; },
      unsubscribe: ws => subscribed.delete(ws),
      cleanup: ws => subscribed.delete(ws),
      getCount: () => subscribed.size,
    },
    chainTipState: { getInitialTip: async () => null },
    console: { log() {} },
  };
  new Function(...Object.keys(scope), source.slice(start, end))(...Object.values(scope));

  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.sent = [];
  ws.send = text => ws.sent.push(JSON.parse(text));
  // Like a real socket, 'close' comes only once the other side answers.
  ws.close = () => { ws.readyState = 2; };
  wss.emit('connection', ws, { headers: {}, socket: { remoteAddress: '192.0.2.1' } });
  return { ws, clients, subscribed };
}

const settle = () => new Promise(resolve => { setImmediate(resolve); });
const SUBSCRIBE = '{"subscribe":"raw_mempool"}';

test('a subscription sent before the rate-limit check finishes is kept', async () => {
  let allow;
  const { ws, clients, subscribed } = setup({ rateLimit: new Promise(resolve => { allow = resolve; }) });
  ws.emit('message', SUBSCRIBE);
  allow(true);
  await settle();
  assert.deepEqual(ws.sent, [{ type: 'subscribed', channel: 'raw_mempool' }]);
  assert.ok(subscribed.has(ws) && clients.has(ws));
});

test('a refused connection keeps no subscription and receives no broadcasts', async () => {
  const { ws, clients, subscribed } = setup({ rateLimit: Promise.resolve(false) });
  ws.emit('message', SUBSCRIBE);
  await settle();
  ws.emit('message', SUBSCRIBE);
  assert.equal(ws.readyState, 2);
  assert.equal(subscribed.size + clients.size, 0);
});

test('a client that leaves during the check is not kept', async () => {
  let allow;
  const { ws, clients } = setup({ rateLimit: new Promise(resolve => { allow = resolve; }) });
  ws.close();
  allow(true);
  await settle();
  assert.equal(clients.size, 0);
});

test('a client without a service key cannot subscribe', async () => {
  const { ws, subscribed } = setup({ rateLimit: Promise.resolve(true), service: false });
  ws.emit('message', SUBSCRIBE);
  await settle();
  assert.equal(subscribed.size, 0);
  assert.deepEqual(ws.sent, []);
});
