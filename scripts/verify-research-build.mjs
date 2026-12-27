// Exercise the actual ISR cache before publishing a mainnet build. Run an
// isolated copy so future-dated pages and test fixtures cannot ship.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { verifyResearchArticle } from '../lib/research-publication.mjs';

const host = '127.0.0.1';
const json = file => JSON.parse(readFileSync(file, 'utf8'));

async function verify(dir) {
  const { parseResearchArticle } = createJiti(import.meta.url)('../lib/research.ts');
  const trace = json('.next/server/middleware.js.nft.json').files;
  const content = path.join(dir, 'content/research');
  const releases = new Map();
  const current = [];
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  for (const file of readdirSync('content/research').filter(name => name.endsWith('.md'))) {
    assert.ok(trace.includes(`../../content/research/${file}`), `Proxy does not include ${file}`);
    const slug = file.slice(0, -3);
    const { releaseAt } = parseResearchArticle(slug, readFileSync(path.join(content, file), 'utf8'));
    if (releaseAt && releaseAt > today) {
      if (!releases.has(releaseAt)) releases.set(releaseAt, []);
      releases.get(releaseAt).push(slug);
    } else {
      current.push(slug);
    }
  }

  // Always test both cache states, even when the editorial queue is empty.
  const tomorrow = new Date(now + 86_400_000).toISOString().slice(0, 10);
  const fixtures = ['release-probe-warm', 'release-probe-cold'];
  for (const slug of fixtures) {
    writeFileSync(path.join(content, slug + '.md'), `---
title: Release probe
summary: UTC rollover check
category: network
reviewed: ${today}
releaseAt: ${tomorrow}
related: [${fixtures.find(other => other !== slug)}]
sources:
  - label: Network
    url: https://zecblock.com/network
---
Release probe.
`, { flag: 'wx' });
  }
  releases.set(tomorrow, [...fixtures, ...(releases.get(tomorrow) ?? [])]);

  const socket = createServer().listen(0, host);
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const server = fork(fileURLToPath(import.meta.url), ['--serve'], {
    cwd: dir, env: { ...process.env, PORT: String(port), HOSTNAME: host },
  });
  const get = (route, init) => fetch(`http://${host}:${port}${route}`, {
    redirect: 'manual', signal: AbortSignal.timeout(10_000), ...init,
  });
  const { previewModeId } = json(path.join(dir, '.next/prerender-manifest.json')).preview;
  const regenerate = route => get(route, { headers: { 'x-prerender-revalidate': previewModeId } });
  const snapshot = async (visible) => {
    // Force a fresh render of the publishers in this copy only.
    for (const route of ['/research', '/research/topic/network', '/research/rss', '/sitemap-content.xml', '/llms.txt', '/llms-full.txt', '/research.md']) {
      const response = await regenerate(route);
      if (!visible && route === '/research/topic/network' && response.status === 404) continue;
      assert.equal(response.status, 200, route);
      const text = await response.text();
      for (const slug of fixtures) {
        assert.equal(text.includes('/research/' + slug), visible, `${route} visibility for ${slug}`);
      }
    }
  };
  const setTime = async (time, skew = false) => {
    const reply = once(server, 'message', { signal: AbortSignal.timeout(5000) });
    server.send({ time, skew });
    await reply;
  };
  try {
    for (let i = 0; i < 100; i++) {
      assert.equal(server.exitCode, null, 'standalone server exited during startup');
      if (await get('/robots.txt').then(r => r.ok, () => false)) break;
      if (i === 99) throw new Error('standalone server did not start');
      await delay(100);
    }
    const checkArticle = async slug => {
      const html = await verifyResearchArticle(slug, (url, init) => get(new URL(url).pathname, init));
      const url = `https://zecblock.com/research/${slug}`;
      const meta = selector => html.querySelector(selector)?.getAttribute('content');
      assert.ok(html.querySelector('title')?.text.trim(), url);
      assert.ok(meta('meta[name="description"]')?.trim(), url);
      assert.equal(meta('meta[name="robots"]'), 'index, follow', url);
      assert.equal(meta('meta[property="og:url"]'), url);
      assert.ok(meta('meta[name="twitter:card"]'), url);
      const schemas = html.querySelectorAll('script[type="application/ld+json"]').map(el => JSON.parse(el.text));
      assert.ok(schemas.some(item => item.url === url && /^(Tech)?Article$/.test(item['@type'])), url);
    };
    for (const slug of current) await checkArticle(slug);
    for (const date of [...releases.keys()].sort()) {
      const slugs = releases.get(date);
      const warm = `/research/${slugs[0]}`;
      await setTime(Date.parse(date) - 1);
      if (date === tomorrow) await snapshot(false);
      for (const url of [warm, warm + '.md']) {
        const early = await get(url);
        assert.equal(early.status, 404, url);
        assert.match(early.headers.get('cache-control') ?? '', /no-store/, url);
        assert.match(early.headers.get('x-robots-tag') ?? '', /noindex/, url);
      }
      await setTime(Date.parse(date));
      for (const slug of slugs) await checkArticle(slug);
      if (date === tomorrow) {
        if (process.env.VERCEL_ENV !== 'preview') {
          // This instance is ready but the public host still serves an old
          // 404 and an unrelated canonical. Neither link may be advertised.
          const initial = await (await get(warm)).text();
          assert.ok(!initial.includes(`href="/research/${fixtures[1]}"`), 'unverified peer in related links');
          await setTime(Date.parse(date), true);
          await snapshot(false);
          await setTime(Date.parse(date) + 1000);
        }
        await snapshot(true);
        await setTime(Date.parse(date) + 529_000); // 00:08:49 UTC
        for (const slug of fixtures) await checkArticle(slug);
        // The Markdown mirror first renders after verification, reading
        // the same related links as HTML without making a nested probe.
        const mirror = await get(warm + '.md');
        assert.equal(mirror.status, 200, warm);
        assert.ok((await mirror.text()).includes('/research/' + fixtures[1]), 'released peer missing from related links');
      }
      assert.equal((await get(warm + '.md')).status, 200, warm);
    }
    console.log(`Verified ${current.length} current and ${[...releases.values()].flat().length - fixtures.length} scheduled research articles and warm/cold UTC rollover.`);
  } finally {
    server.kill();
    if (server.exitCode === null && server.signalCode === null) await once(server, 'exit');
  }
}

if (process.argv[2] === '--serve') {
  // Only the disposable server's clock moves. No application clock switch.
  const { mock } = await import('node:test');
  let simulateSkew = false;
  // Route the public readiness probes back to this isolated server. Never
  // send synthetic slugs or future release dates to the production host.
  const request = globalThis.fetch;
  const { GOVERNANCE_API } = createJiti(import.meta.url)('../lib/governance.ts');
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    // Revalidating the Markdown indexes also refreshes the ballot directory.
    // Exercise its offline fallback without making live calls on the mock clock.
    if (url.href.startsWith(GOVERNANCE_API + '/')) {
      return Promise.resolve(new Response(null, { status: 503, headers: { 'Retry-After': '60' } }));
    }
    if (url.origin !== 'https://zecblock.com' || !url.pathname.startsWith('/research/')) {
      return request(input, init);
    }
    if (simulateSkew && url.pathname === '/research/release-probe-warm') {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    if (simulateSkew && url.pathname === '/research/release-probe-cold') {
      return Promise.resolve(new Response('<link rel="canonical" href="https://zecblock.com/">', {
        headers: { 'content-type': 'text/html' },
      }));
    }
    return request(`http://${host}:${process.env.PORT}${url.pathname}`, init);
  };
  process.on('message', ({ time, skew }) => {
    simulateSkew = skew;
    mock.timers.reset();
    mock.timers.enable({ apis: ['Date'], now: time });
    process.send('ready');
  });
  await import(path.join(process.cwd(), 'server.js'));
} else if (process.env.NEXT_PUBLIC_NETWORK === 'mainnet' && process.env.FORCE_NOINDEX !== 'true'
  && !(process.env.VERCEL_ENV === 'preview' && process.env.ASK_STAGING_ENABLED === 'true')) {
  const dir = mkdtempSync(path.join(tmpdir(), 'zecblock-research-'));
  try {
    cpSync('.next/standalone', dir, { recursive: true });
    await verify(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
