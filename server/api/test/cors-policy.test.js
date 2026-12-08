'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const cors = require('cors');
const { createCorsOptionsDelegate } = require('../cors-policy');

async function withApp(fn) {
  const blocked = [];
  const app = express();
  app.use(cors(createCorsOptionsDelegate({
    allowedOrigins: ['https://zecblock.com'],
    exposedHeaders: ['X-Request-Id'],
    onBlocked: (method, origin) => blocked.push(`${method} ${origin}`),
  })));
  app.get('/v1/network/info', (req, res) => res.json({ ok: true }));
  app.post('/v1/mcp', (req, res) => res.json({ ok: true }));
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base, blocked);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('GET from an unlisted website is allowed for any origin, without credentials', async () => {
  await withApp(async (base, blocked) => {
    for (const origin of ['https://community.example', 'null', 'https://zecblock-abc-kenbaks-projects.vercel.app']) {
      const res = await fetch(`${base}/v1/network/info`, { headers: { Origin: origin } });
      assert.equal(res.status, 200, origin);
      assert.equal(res.headers.get('access-control-allow-origin'), '*', origin);
      assert.equal(res.headers.get('access-control-allow-credentials'), null, origin);
      assert.match(res.headers.get('access-control-expose-headers'), /X-Request-Id/);
    }
    assert.deepEqual(blocked, []);
  });
});

test('HEAD and a GET preflight from an unlisted website are allowed', async () => {
  await withApp(async (base) => {
    const head = await fetch(`${base}/v1/network/info`, { method: 'HEAD', headers: { Origin: 'https://community.example' } });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('access-control-allow-origin'), '*');
    const preflight = await fetch(`${base}/v1/network/info`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://community.example', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-api-key' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET,HEAD');
    assert.equal(preflight.headers.get('access-control-allow-headers'), 'x-api-key');
  });
});

test('POST and its preflight from an unlisted website are refused with 403', async () => {
  await withApp(async (base, blocked) => {
    const post = await fetch(`${base}/v1/mcp`, { method: 'POST', headers: { Origin: 'https://community.example' } });
    assert.equal(post.status, 403);
    assert.equal(post.headers.get('access-control-allow-origin'), null);
    const preflight = await fetch(`${base}/v1/mcp`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://community.example', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(preflight.status, 403);
    assert.deepEqual(blocked, ['POST https://community.example', 'OPTIONS https://community.example']);
  });
});

test('our origins keep the reflected origin with credentials for reads and writes', async () => {
  await withApp(async (base) => {
    for (const [method, path] of [['GET', '/v1/network/info'], ['POST', '/v1/mcp']]) {
      const res = await fetch(`${base}${path}`, { method, headers: { Origin: 'https://zecblock.com' } });
      assert.equal(res.status, 200, method);
      assert.equal(res.headers.get('access-control-allow-origin'), 'https://zecblock.com', method);
      assert.equal(res.headers.get('access-control-allow-credentials'), 'true', method);
      assert.match(res.headers.get('vary') || '', /Origin/, method);
    }
  });
});

test('browser extensions and requests without Origin keep working for every method', async () => {
  await withApp(async (base) => {
    const ext = await fetch(`${base}/v1/mcp`, { method: 'POST', headers: { Origin: 'chrome-extension://abcdef' } });
    assert.equal(ext.status, 200);
    assert.equal(ext.headers.get('access-control-allow-origin'), 'chrome-extension://abcdef');
    const noOrigin = await fetch(`${base}/v1/mcp`, { method: 'POST' });
    assert.equal(noOrigin.status, 200);
  });
});

test('open POST paths accept any origin without credentials; others stay blocked', async () => {
  const blocked = [];
  const app = express();
  app.use(cors(createCorsOptionsDelegate({
    allowedOrigins: ['https://zecblock.com'],
    onBlocked: (method, origin) => blocked.push(`${method} ${origin}`),
    openPostPaths: ['/api/bonsai/faucet'],
  })));
  app.post('/api/bonsai/faucet', (req, res) => res.json({ ok: true }));
  app.post('/api/other', (req, res) => res.json({ ok: true }));
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const pre = await fetch(`${base}/api/bonsai/faucet`, { method: 'OPTIONS', headers: { Origin: 'https://site.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
    assert.equal(pre.headers.get('access-control-allow-origin'), '*');
    assert.equal(pre.headers.get('access-control-allow-credentials'), null);
    const ok = await fetch(`${base}/api/bonsai/faucet`, { method: 'POST', headers: { Origin: 'https://site.example' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('access-control-allow-origin'), '*');
    const no = await fetch(`${base}/api/other`, { method: 'POST', headers: { Origin: 'https://site.example' } });
    assert.equal(no.status, 403);
    assert.deepEqual(blocked, ['POST https://site.example']);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
