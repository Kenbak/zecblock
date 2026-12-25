'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const code = ts.transpileModule(fs.readFileSync('lib/bonsai-wallets.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, () => { throw new Error('no imports expected'); });
const { BONSAI_WALLETS, withLatestRelease } = mod.exports;

const wallet = { ...BONSAI_WALLETS[0], repo: 'a/b', version: 'v1.9.0', released: '2026-12-01', href: 'https://github.com/a/b/releases/tag/v1.9.0' };
const release = (tag, over = {}) => ({ tag_name: tag, html_url: `https://github.com/a/b/releases/tag/${tag}`, published_at: '2026-12-24T10:00:00Z', draft: false, prerelease: false, ...over });

test('the latest release replaces the listed one, whatever the tag style', () => {
  for (const [tag, version] of [['v1.10.0', 'v1.10.0'], ['release/v2.0.1', 'v2.0.1'], ['zkool-v6.41.0', 'v6.41.0'], ['3.24.0-4530', '3.24.0']]) {
    const got = withLatestRelease(wallet, release(tag));
    assert.equal(got.version, version);
    assert.equal(got.released, '2026-12-24');
    assert.equal(got.href, `https://github.com/a/b/releases/tag/${tag}`);
  }
});

test('an unusable or older release keeps the listed one', () => {
  for (const bad of [null, {}, { message: 'API rate limit exceeded' }, release('beta'), release('v2.0.0-rc.1'),
    release('v2.0.0', { prerelease: true }), release('v2.0.0', { draft: true }), release('v1.8.9'),
    release('v2.0.0', { published_at: null }), release('v2.0.0', { html_url: 'https://example.com/v2.0.0' })]) {
    assert.deepEqual(withLatestRelease(wallet, bad), wallet);
  }
});

test('every listed release links to its own repository', () => {
  for (const w of BONSAI_WALLETS) assert.ok(w.href.startsWith(`https://github.com/${w.repo}/releases/tag/`), w.name);
});
