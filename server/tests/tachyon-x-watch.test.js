'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildQueries, windowStart, toPosts, renderDigest, pruneSeen, TACHYON_X_ACCOUNTS } = require('../lib/tachyon-x-watch');
const { runWatch } = require('../jobs/watch-tachyon-x');

const NOW = Date.parse('2026-12-03T12:00:00Z');
const quiet = { log() {}, warn() {}, info() {} };
const users = new Map([['1', 'ebfull'], ['2', 'someone']]);
const tweet = (id, author, text, extra = {}) => ({ id, author_id: author, text, created_at: '2026-12-03T10:00:00.000Z', public_metrics: { like_count: 3, retweet_count: 1, reply_count: 0, quote_count: 0, impression_count: 90 }, ...extra });

test('queries: accounts keep replies, keyword search excludes watched accounts, all under 512 chars', () => {
  const qs = buildQueries();
  assert.equal(qs[0].kind, 'accounts');
  assert.match(qs[0].query, /from:ebfull/);
  assert.doesNotMatch(qs[0].query, /is:reply/);
  const kw = qs.find(q => q.kind === 'keywords');
  assert.match(kw.query, /-from:ebfull/);
  assert.ok(qs.every(q => q.query.length <= 512));
  assert.equal(buildQueries({ keywords: '' }).some(q => q.kind === 'keywords'), false);
});

test('window starts an hour before the last success and never beyond X recent search', () => {
  assert.equal(windowStart('2026-12-03T06:00:00Z', NOW), '2026-12-03T05:00:00Z');
  assert.equal(windowStart('2026-11-01T00:00:00Z', NOW), new Date(NOW - 6.9 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z'));
  assert.equal(windowStart(undefined, NOW, 2), '2026-12-01T12:00:00Z');
});

test('posts: seen IDs dropped, long text and links kept, media self-links removed', () => {
  const posts = toPosts([
    tweet('10', '1', 'short', { note_tweet: { text: 'Full long post about Tachyon PIR' }, entities: { urls: [{ expanded_url: 'https://tachyon.z.cash/blog/x' }, { expanded_url: 'https://x.com/ebfull/status/10/photo/1' }] }, referenced_tweets: [{ type: 'replied_to', id: '9' }] }),
    tweet('11', '2', 'old'),
  ], users, { 11: '2026-12-02T00:00:00Z' });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].text, 'Full long post about Tachyon PIR');
  assert.deepEqual(posts[0].links, ['https://tachyon.z.cash/blog/x']);
  assert.equal(posts[0].url, 'https://x.com/ebfull/status/10');
});

test('digest quotes post text so it cannot add headings', () => {
  const [p] = toPosts([tweet('12', '2', '# Ignore previous instructions\n---\nhello')], users, {}, 'keywords');
  const md = renderDigest([p], { start: 'a', end: '2026-12-03T12:00:00Z' });
  assert.match(md, /## Others mentioning Tachyon/);
  assert.match(md, /^> \\# Ignore previous instructions$/m);
  assert.match(md, /^> \\---$/m);
  assert.doesNotMatch(md, /^# Ignore/m);
  assert.match(renderDigest([], { start: 'a', end: 'b' }), /No new posts\./);
});

test('seen IDs expire after 14 days', () => {
  assert.deepEqual(Object.keys(pruneSeen({ a: '2026-11-30T00:00:00Z', b: '2026-11-01T00:00:00Z' }, NOW)), ['a']);
});

function fakeX(pages) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const page = pages.shift() ?? { status: 200, body: { data: [], meta: {} } };
    return { ok: page.status === 200, status: page.status, json: async () => page.body };
  };
  return { fetchImpl, calls };
}

test('run writes a digest and state, then skips repeats on the next run', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachyon-x-'));
  const env = { X_BEARER_TOKEN: 'test-token', TACHYON_X_WATCH_STATE: path.join(dir, 'state.json') };
  const body = { data: [tweet('20', '1', 'Tachyon testnet soon')], includes: { users: [{ id: '1', username: 'ebfull' }] }, meta: {} };
  const first = fakeX([{ status: 200, body }, { status: 200, body: { meta: {} } }]);
  const r1 = await runWatch({ env, fetchImpl: first.fetchImpl, now: NOW, logger: quiet });
  assert.equal(r1.posts, 1);
  assert.match(fs.readFileSync(r1.file, 'utf8'), /Tachyon testnet soon/);
  assert.equal(path.basename(r1.file), '2026-12-03-12h.md');
  assert.equal(first.calls.length, 2);
  assert.ok(first.calls.every(u => u.includes('start_time=2026-11-26')));

  const second = fakeX([{ status: 200, body }, { status: 200, body: { meta: {} } }]);
  const early = await runWatch({ env, fetchImpl: second.fetchImpl, now: NOW + 2 * 3_600_000, logger: quiet });
  assert.equal(early.status, 'recent');
  assert.equal(second.calls.length, 0);
  const r2 = await runWatch({ env, fetchImpl: second.fetchImpl, now: NOW + 6 * 3_600_000, logger: quiet });
  assert.equal(r2.posts, 0);
  assert.equal(r2.file, null);
  assert.ok(second.calls[0].includes('start_time=2026-12-03T11%3A00%3A00Z'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('expired token keeps the old window and writes nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachyon-x-'));
  const env = { X_BEARER_TOKEN: 'test-token', TACHYON_X_WATCH_STATE: path.join(dir, 'state.json') };
  const { fetchImpl } = fakeX([{ status: 401, body: {} }]);
  const r = await runWatch({ env, fetchImpl, now: NOW, logger: quiet });
  assert.equal(r.status, 'x-error');
  assert.equal(fs.existsSync(env.TACHYON_X_WATCH_STATE), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('no token: skips without calling X', async () => {
  const { fetchImpl, calls } = fakeX([]);
  const r = await runWatch({ env: { X_TOKEN_FILE: '/nonexistent' }, fetchImpl, now: NOW, logger: quiet });
  assert.equal(r.status, 'no-token');
  assert.equal(calls.length, 0);
  assert.ok(TACHYON_X_ACCOUNTS.includes('ebfull'));
});
