'use strict';
// Verification pass. One solved Turnstile challenge is exchanged for a signed,
// short-lived pass, so a visitor's follow-up questions do not each wait for a
// new challenge (measured: 39–50 s between consecutive Turnstile tokens).
// The pass carries only an expiry and a random nonce; its use counter is the
// only server state and expires with it. Site-wide request, AI, SQL and spend
// limits still apply to every request made with a pass.
const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { askError } = require('./ask-errors');

const PREFIX = 'zp1.';
const PASS_TTL_MS = 20 * 60 * 1000;
const PASS_MAX_USES = 60;
const USE_KEY = 'ask:{mainnet}:pass-uses:v1:';

const b64 = value => Buffer.from(value).toString('base64url');
const sign = (secret, payload) => createHmac('sha256', secret).update('zift-pass:' + payload).digest('base64url');

function issuePass(secret, now = Date.now()) {
  if (typeof secret !== 'string' || secret.length < 32) throw askError('unavailable');
  const expiresAt = now + PASS_TTL_MS;
  const payload = b64(JSON.stringify({ e: Math.floor(expiresAt / 1000), n: randomBytes(12).toString('base64url') }));
  return { pass: `${PREFIX}${payload}.${sign(secret, payload)}`, expiresAt, uses: PASS_MAX_USES };
}

const isPass = token => typeof token === 'string' && token.startsWith(PREFIX);

function readPass(secret, token, now = Date.now()) {
  if (!isPass(token) || token.length > 256) throw askError('verification');
  const [payload, signature] = token.slice(PREFIX.length).split('.');
  if (!payload || !signature) throw askError('verification');
  const expected = Buffer.from(sign(secret, payload)), given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw askError('verification');
  let claims;
  try { claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { throw askError('verification'); }
  if (!Number.isSafeInteger(claims?.e) || typeof claims?.n !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(claims.n)) throw askError('verification');
  if (claims.e * 1000 <= now || claims.e * 1000 > now + PASS_TTL_MS + 60000) throw askError('verification');
  return claims;
}

// Counts one admitted request against the pass; past the limit the visitor
// solves a new challenge.
async function consumePass(redis, secret, token, now = Date.now()) {
  const claims = readPass(secret, token, now);
  const key = USE_KEY + claims.n;
  let uses;
  try { uses = Number(await redis.incr(key)); await redis.expire(key, Math.max(1, claims.e - Math.floor(now / 1000) + 60)); }
  catch { throw askError('unavailable'); }
  if (!Number.isSafeInteger(uses) || uses > PASS_MAX_USES) throw askError('verification');
  return { remaining: PASS_MAX_USES - uses, expiresAt: claims.e * 1000 };
}

module.exports = { PREFIX, PASS_TTL_MS, PASS_MAX_USES, USE_KEY, issuePass, isPass, readPass, consumePass };
