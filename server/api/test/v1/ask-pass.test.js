'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { issuePass, readPass, consumePass, PASS_MAX_USES, PASS_TTL_MS, USE_KEY } = require('../../v1/lib/ask-pass');
const { admit, ADMIT } = require('../../v1/lib/ask-budget');
const { createAskRouter } = require('../../v1/routes/ask');

const secret = 'a'.repeat(32), now = Date.parse('2026-12-03T10:00:00Z');
function fakeRedis() {
  const counts = new Map(), ttl = new Map();
  return { counts, ttl, isReady: true,
    async incr(key) { counts.set(key, (counts.get(key) || 0) + 1); return counts.get(key); },
    async expire(key, seconds) { ttl.set(key, seconds); },
    async eval(script) { assert.equal(script, ADMIT); return 1; },
    async hIncrBy() {}, };
}
const request = challenge => ({ body: { challenge }, v1: { abortSignal: new AbortController().signal } });
const config = { abuseSecret: secret, challengeSecret: 'fixture', challengeHostname: 'example.test' };

test('a pass is signed, expires after 20 minutes and carries no identifier but a random nonce', () => {
  const { pass, expiresAt, uses } = issuePass(secret, now);
  assert.match(pass, /^zp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(expiresAt, now + PASS_TTL_MS); assert.equal(uses, PASS_MAX_USES);
  const claims = readPass(secret, pass, now);
  assert.deepEqual(Object.keys(claims).sort(), ['e', 'n']);
  assert.throws(() => readPass(secret, pass, now + PASS_TTL_MS + 1000), error => error.askKind === 'verification');
  assert.throws(() => readPass('b'.repeat(32), pass, now), error => error.askKind === 'verification');
  const [prefix, payload, signature] = pass.split('.');
  const forged = Buffer.from(JSON.stringify({ e: Math.floor(now / 1000) + 99999, n: 'x'.repeat(16) })).toString('base64url');
  assert.throws(() => readPass(secret, `${prefix}.${forged}.${signature}`, now), error => error.askKind === 'verification');
  assert.throws(() => readPass(secret, `${prefix}.${payload}`, now), error => error.askKind === 'verification');
});

test('each admitted request uses the pass, up to its limit', async () => {
  const redis = fakeRedis(), { pass } = issuePass(secret, now);
  for (let i = 0; i < PASS_MAX_USES; i++) await consumePass(redis, secret, pass, now);
  await assert.rejects(consumePass(redis, secret, pass, now), error => error.askKind === 'verification');
  const [key] = redis.counts.keys();
  assert.ok(key.startsWith(USE_KEY)); assert.ok(redis.ttl.get(key) > 0 && redis.ttl.get(key) <= PASS_TTL_MS / 1000 + 60);
});

test('admission accepts a pass without contacting Cloudflare, and a Turnstile token still verifies', async () => {
  let verified = 0;
  const fetchImpl = async () => { verified++; return Response.json({ success: true, action: 'ask', hostname: 'example.test' }); };
  const redis = fakeRedis(), { pass } = issuePass(secret);
  await admit(redis, config, request(pass), fetchImpl);
  assert.equal(verified, 0);
  await admit(redis, config, request('turnstile-token'), fetchImpl);
  assert.equal(verified, 1);
  await assert.rejects(admit(redis, config, request('zp1.bad.sig'), fetchImpl), error => error.askKind === 'verification');
});

test('POST /ask/pass exchanges one verified challenge for a pass', async t => {
  const env = { ASK_ENABLED: 'true', ASK_PROVIDER: 'openai', ASK_MODEL: 'fixture', ASK_API_KEY: 'fixture', ASK_DAILY_CALL_LIMIT: '100', ASK_DAILY_BUDGET_USD: '1', ASK_MONTHLY_BUDGET_USD: '5', ASK_MAX_INPUT_USD_PER_MILLION: '0.25', ASK_MAX_OUTPUT_USD_PER_MILLION: '0.75', ASK_ABUSE_SECRET: secret, ASK_TURNSTILE_SECRET: 'fixture', ASK_TURNSTILE_HOSTNAME: 'example.test', ASK_TURNSTILE_SITE_KEY: 'fixture-site' };
  let success = true;
  const router = createAskRouter(env, { redis: fakeRedis(), challengeFetch: async () => Response.json({ success, action: 'ask', hostname: 'example.test' }) });
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.v1 = { network: 'mainnet', requestId: 'fixture', abortSignal: new AbortController().signal }; next(); });
  app.use('/ask', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close());
  const post = body => fetch(`http://127.0.0.1:${server.address().port}/ask/pass`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const ok = await post({ challenge: 'turnstile-token' });
  assert.equal(ok.status, 200);
  const { data } = await ok.json();
  assert.match(data.pass, /^zp1\./); assert.ok(readPass(secret, data.pass));
  assert.equal((await post({ challenge: 'x', extra: 1 })).status, 400);
  assert.equal((await post({ challenge: data.pass })).status, 403);
  success = false;
  assert.equal((await post({ challenge: 'turnstile-token' })).status, 403);
});
