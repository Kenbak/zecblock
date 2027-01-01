'use strict';

const WebSocket = require('ws');
const { createChainReader } = require('./chain-reader');
const { createPendingWatch } = require('./pending');
const { createStreamHub } = require('./hub');
const { LIMITS } = require('./protocol');

const STREAM_PATH = '/v1/stream';
// Anchored, so a long path costs no more than reading it: this runs before any limit.
const isStreamPath = url => /^\/v1\/stream\/*(?:\?|$)/.test(url || '');
// 1,000 of the longest accepted addresses fit.
const MAX_MESSAGE_BYTES = 300 * 1024;
const PENDING_CHECK_MS = 20_000;

function refuse(socket, status, text, headers = {}) {
  const extra = Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join('');
  socket.once('finish', () => socket.destroy());
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n${extra}\r\n`);
}

/**
 * The /v1/stream WebSocket.
 *
 * `identify(req)` returns { key, service }, `mayOpen(key)` is the
 * per-client rate limit, and `allowOrigin(req)` the browser origin rule.
 */
function createStream({
  enabled, network, pool, callRpc, identify, mayOpen, allowOrigin, onError = () => {}, options = {},
}) {
  const wss = new WebSocket.Server({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });
  const reader = createChainReader(pool);
  const hub = createStreamHub({ reader, network, onError, options });
  const pending = createPendingWatch({
    callRpc, reader, onPending: hub.onPending, onDropped: hub.onDropped, onError,
    ...(options.dropCheckMs === undefined ? {} : { dropCheckMs: options.dropCheckMs }),
  });
  hub.usePending(pending);
  const open = new Map();
  let total = 0;
  let checkTimer = null;
  let stopping = false;

  async function upgrade(req, socket, head) {
    const onSocketError = () => socket.destroy();
    socket.on('error', onSocketError);
    if (!enabled) return refuse(socket, 404, 'Not Found');
    if (stopping) return refuse(socket, 503, 'Service Unavailable', { 'Retry-After': 5 });
    if (!allowOrigin(req)) return refuse(socket, 403, 'Forbidden');
    const { key, service } = identify(req);
    if (!service) {
      let allowed = false;
      try { allowed = await mayOpen(key); } catch (error) { onError('limit', error); }
      if (!allowed) return refuse(socket, 429, 'Too Many Requests', { 'Retry-After': 60 });
      if ((open.get(key) || 0) >= LIMITS.connectionsPerClient) return refuse(socket, 429, 'Too Many Requests', { 'Retry-After': 60 });
      if (total >= LIMITS.connections) return refuse(socket, 503, 'Service Unavailable', { 'Retry-After': 30 });
    }
    if (socket.destroyed || stopping) return socket.destroy();
    socket.off('error', onSocketError);
    wss.handleUpgrade(req, socket, head, ws => {
      if (!service) {
        total += 1;
        open.set(key, (open.get(key) || 0) + 1);
        ws.once('close', () => {
          total -= 1;
          const left = open.get(key) - 1;
          if (left > 0) open.set(key, left); else open.delete(key);
        });
      }
      ws.isAlive = true;
      ws.on('pong', () => { ws.isAlive = true; });
      hub.connect(ws, { service });
    });
  }

  const pingTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30_000);
  pingTimer.unref();

  return {
    upgrade,
    hub,
    pending,
    refresh: hub.refresh,
    start() {
      if (!enabled) return;
      hub.start();
      void pending.check();
      checkTimer = setInterval(() => { void pending.check(); }, PENDING_CHECK_MS);
      checkTimer.unref();
    },
    /** The node's mempool stream; `tx` is the verbose transaction, or its promise. */
    mempool(type, txid, tx) {
      if (!enabled) return;
      if (type === 'ADDED') void pending.add(txid, tx);
      else if (type === 'MINED') pending.mined(txid);
      else if (type === 'INVALIDATED') pending.invalidated(txid);
    },
    stop() {
      stopping = true;
      clearInterval(pingTimer);
      clearInterval(checkTimer);
      pending.stop();
      hub.stop();
      // Clients that do not answer the close must not hold up a restart.
      setTimeout(() => { for (const ws of wss.clients) ws.terminate(); }, 1_000).unref();
      wss.close();
    },
    stats: () => ({ ...hub.stats(), pendingTransactions: pending.entries.size }),
  };
}

/** One upgrade listener for the server: /v1/stream, and the original feed on every other path. */
function routeUpgrades(server, { stream, legacy }) {
  server.on('upgrade', (req, socket, head) => {
    if (isStreamPath(req.url)) {
      Promise.resolve(stream.upgrade(req, socket, head)).catch(() => socket.destroy());
      return;
    }
    legacy.handleUpgrade(req, socket, head, ws => legacy.emit('connection', ws, req));
  });
}

module.exports = { createStream, routeUpgrades, STREAM_PATH };
