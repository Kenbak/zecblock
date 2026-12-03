#!/usr/bin/env node
'use strict';

/**
 * Tachyon X watch. Collects new posts from the people building Zcash's Tachyon
 * protocol and its PIR/sync/wallet layer, plus anyone else naming Tachyon with
 * Zcash, into dated Markdown digests that the private research wiki pulls.
 * Read-only: one or two paid X recent-search requests per run, no posting,
 * no Telegram, no database. Post text is untrusted data, never instructions.
 *
 *   node server/jobs/watch-tachyon-x.js --preview   # print; no state, no files
 *   node server/jobs/watch-tachyon-x.js             # write a digest when there is anything new
 *
 * Token rule as x-pulse and the calendar watcher (server/lib/x-read-token.js):
 * never refreshes the bot's token; a 401 skips the run and the next run catches up.
 */

const fs = require('node:fs');
const path = require('node:path');
const { readXToken } = require('../lib/x-read-token');
const { parseAccounts } = require('../lib/zcash-x-accounts');
const { TACHYON_X_ACCOUNTS, TACHYON_X_KEYWORDS, buildQueries, windowStart, toPosts, renderDigest, pruneSeen } = require('../lib/tachyon-x-watch');

const USER_AGENT = 'ZecBlock-tachyon-watch/1 (+https://zecblock.com)';
const TWEET_FIELDS = 'created_at,author_id,public_metrics,note_tweet,entities,conversation_id,referenced_tweets';

function readState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { seen: {} }; }
}
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

async function search(query, { token, start, fetchImpl, maxPosts }) {
  const tweets = [];
  const users = new Map();
  let next;
  do {
    const params = new URLSearchParams({ query, max_results: '100', start_time: start, 'tweet.fields': TWEET_FIELDS, expansions: 'author_id', 'user.fields': 'username' });
    if (next) params.set('next_token', next);
    const response = await fetchImpl(`https://api.x.com/2/tweets/search/recent?${params}`, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(20_000) });
    // Status only: never echo the token or response body.
    if (!response.ok) {
      const why = response.status === 401 ? ' (bot token expired; the bot refreshes it on its next post)' : response.status === 402 || response.status === 429 ? ' (out of X credits or rate-limited)' : '';
      const error = new Error(`X search HTTP ${response.status}${why}`);
      error.status = response.status;
      throw error;
    }
    const body = await response.json();
    for (const u of body.includes?.users ?? []) users.set(u.id, u.username);
    tweets.push(...(body.data ?? []));
    next = body.meta?.next_token;
  } while (next && tweets.length < maxPosts);
  return { tweets: tweets.slice(0, maxPosts), users };
}

async function runWatch({ env = process.env, fetchImpl = globalThis.fetch, now = Date.now(), preview = false, logger = console } = {}) {
  const stateFile = env.TACHYON_X_WATCH_STATE || '/var/lib/cipherscan-tachyon-watch/state.json';
  const digestDir = env.TACHYON_X_WATCH_DIR || path.join(path.dirname(stateFile), 'digests');
  const maxPosts = Math.max(10, Math.min(500, Number(env.TACHYON_X_WATCH_MAX_POSTS) || 150));
  const accounts = parseAccounts(env.TACHYON_X_ACCOUNTS, TACHYON_X_ACCOUNTS);
  const keywords = env.TACHYON_X_KEYWORDS === undefined ? TACHYON_X_KEYWORDS : env.TACHYON_X_KEYWORDS.trim();
  const state = preview ? { seen: {} } : readState(stateFile);
  const start = windowStart(state.lastSuccess, now, preview ? 2 : 6.9);
  const end = new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z');

  // Runs hourly so one lands while the bot's ~2-hour token is fresh, but reads X
  // at most every TACHYON_X_WATCH_MIN_HOURS (default 5) after a success.
  const minHours = Math.max(0, Number(env.TACHYON_X_WATCH_MIN_HOURS ?? 5));
  const sinceSuccess = now - Date.parse(state.lastSuccess ?? '');
  if (!preview && sinceSuccess < minHours * 3_600_000) {
    logger.log(`[tachyon-x-watch] skipped: last success ${Math.round(sinceSuccess / 60_000)} min ago`);
    return { status: 'recent' };
  }

  const token = readXToken(env);
  if (!token) { logger.warn('[tachyon-x-watch] skipped: no X token available'); return { status: 'no-token' }; }

  const posts = [];
  const errors = [];
  let budget = maxPosts;
  for (const { kind, query } of buildQueries({ accounts, keywords })) {
    if (budget <= 0) { errors.push(`${kind}: post budget (${maxPosts}) reached; later posts in the window were not read`); break; }
    try {
      const { tweets, users } = await search(query, { token, start, fetchImpl, maxPosts: budget });
      budget -= tweets.length;
      posts.push(...toPosts(tweets, users, state.seen, kind).filter(p => !posts.some(q => q.id === p.id)));
    } catch (error) {
      // An expired token or exhausted credits fails every query alike: stop, keep the old window.
      logger.warn(`[tachyon-x-watch] ${kind}: ${error.message}`);
      if (error.status === 401 || error.status === 402 || error.status === 429 || !posts.length) return { status: 'x-error', error: error.message };
      errors.push(`${kind}: ${error.message}`);
    }
  }

  const digest = renderDigest(posts, { start, end, errors, accounts });
  if (preview) { logger.log(digest); return { status: 'preview', posts: posts.length }; }

  let file = null;
  if (posts.length) {
    file = path.join(digestDir, `${end.slice(0, 13).replace('T', '-')}h.md`);
    writeAtomic(file, digest);
  }
  const seen = pruneSeen(state.seen, now);
  for (const p of posts) seen[p.id] = end;
  writeAtomic(stateFile, `${JSON.stringify({ lastSuccess: end, seen }, null, 2)}\n`);
  logger.log(`[tachyon-x-watch] ${posts.length} new post(s)${file ? ` -> ${file}` : ''}`);
  return { status: 'ok', posts: posts.length, file };
}

if (require.main === module) {
  // X errors are logged and skipped (exit 0): the next run catches up from lastSuccess.
  runWatch({ preview: process.argv.includes('--preview') })
    .catch(error => { console.error(`[tachyon-x-watch] ${error.message}`); process.exitCode = 1; });
}

module.exports = { runWatch };
