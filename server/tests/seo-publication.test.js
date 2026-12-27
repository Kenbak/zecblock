const assert = require('node:assert/strict');
const test = require('node:test');

const origin = 'https://zecblock.com';
const html = (body, headers) => new Response(body, { headers: { 'content-type': 'text/html', ...headers } });
const canonical = url => `<link href="${url}" rel="canonical">`;
const article = slug => `<article data-research-slug="${slug}"><h1>Title</h1></article>`;

test('IndexNow retries the direct article URL and withholds only failed research pages', async () => {
  const { readyPages } = await import('../../scripts/indexnow-newsletter.mjs');
  const pages = [['newsletter', 'weekly'], ['research', 'guide'], ['research', 'missing']];
  const requests = [];
  const waits = [];
  const { ready, errors } = await readyPages(pages, {
    request: async (url, options) => {
      assert.equal(options.redirect, 'manual');
      requests.push(url);
      if (requests.length === 1) return new Response(null, { status: 404 });
      if (url.endsWith('missing')) throw new Error('timeout');
      return html(canonical(url) + article('guide'));
    },
    wait: async ms => waits.push(ms),
  });
  assert.deepEqual(requests, ['guide', 'guide', 'missing', 'missing', 'missing'].map(slug => origin + '/research/' + slug));
  assert.deepEqual(waits, [2000, 2000, 2000]);
  assert.deepEqual(ready, pages.slice(0, 2));
  assert.deepEqual(errors, ['/research/missing: timeout']);
});

test('research checks reject redirects, soft errors, other canonicals and noindex responses', async () => {
  const { verifyResearchArticle } = await import('../../lib/research-publication.mjs');
  const link = canonical(origin + '/research/guide');
  const valid = link + article('guide');
  for (const [response, failure] of [
    [new Response(null, { status: 301, headers: { location: origin } }), /HTTP 301/],
    [new Response(null, { status: 503 }), /HTTP 503/],
    [new Response(valid), /HTML/],
    [html(article('guide')), /canonical/],
    [html(canonical(origin) + article('guide')), /canonical/],
    [html(link + valid), /canonical/],
    [html(link + '<h1>Not found</h1>'), /missing article/],
    [html(link + article('different')), /missing article/],
    [html(valid.replace('Title', ' ')), /heading/],
    [html(valid, { 'X-Robots-Tag': 'noindex, follow' }), /indexing/],
    [html('<meta name="googlebot" content="none">' + valid), /indexing/],
    [html('<meta name="robots" content="noindex">' + valid), /indexing/],
  ]) {
    await assert.rejects(verifyResearchArticle('guide', async () => response), failure);
  }
});

const status = 'https://status.zecblock.com';
const archive = (url, target, og = target) => canonical(target) + `<meta content="${og}" property="og:url">` +
  `<div data-url="${url.replace(/\/(maintenance|incidents)\//, '/$1-content/')}"></div>`;

test('all ten status archives need a direct response and their own month range in the HTML', async () => {
  const { archives, checkArchive } = await import('../../scripts/verify-status-archives.mjs');
  assert.equal(new Set(archives).size, 10);
  for (const path of archives) {
    const url = status + path;
    const history = url.replace(/\/(maintenance|incidents)\//, '/$1-content/');
    const [year, month] = path.split('/').at(-1).split('-').map(Number);
    const months = [1, 2, 3].map(offset => new Date(Date.UTC(year, month - offset)).toLocaleDateString(
      'en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' },
    ));
    await checkArchive(path, async (target, options) => {
      assert.equal(options.redirect, 'manual');
      if (target === history) return html(months.join('\n'));
      assert.equal(target, url);
      return html(archive(url, url));
    });
    await assert.rejects(checkArchive(path, async target =>
      target === history ? html(months[0]) : html(archive(url, url))), /missing archive content/);
    await assert.rejects(checkArchive(path, async () => html(archive(status + '/', url))), /archive content/);
    await assert.rejects(checkArchive(path, async () => html(archive(url, url, status))), /og:url/);
    await assert.rejects(checkArchive(path, async () => html(canonical(url) + archive(url, url))), /expected one/);
    await assert.rejects(checkArchive(path, async () => new Response(null, { status: 301 })), /HTTP 301/);
  }
});

test('status checks expose the full-date redirect without following the homepage or arbitrary links', async () => {
  const { checkArchive } = await import('../../scripts/verify-status-archives.mjs');
  const path = '/incidents/2026-10/2026-12';
  const alias = status + '/incidents/2026-10-01/2026-12-01';
  const seen = [];
  for (const target of [alias, origin]) {
    await assert.rejects(checkArchive(path, async (url, options) => {
      assert.equal(options.redirect, 'manual');
      seen.push(url);
      if (url === alias) return new Response(null, { status: 301, headers: { location: status + '/' } });
      return html(archive(url, target));
    }), target === alias ? /HTTP 301 to https:\/\/status\.zecblock\.com\// : /canonical/);
  }
  assert.deepEqual(seen, [status + path, alias, status + path]);
});
