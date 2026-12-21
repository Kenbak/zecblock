const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = (file) => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

// Hub pages link back to the explorer homepage in their body text, not only via the logo.
test('about, learn, press and docs link to the explorer homepage in their content', () => {
  for (const file of ['app/about/page.tsx', 'app/learn/page.tsx', 'app/press/page.tsx', 'app/docs/page.tsx']) {
    assert.match(source(file), /<Link href="\/"[^>]*>[^<]*Zcash[^<]*explorer<\/Link>/, file);
  }
});

test('site icons include a PNG of at least 48px for search results', () => {
  const layout = source('app/layout.tsx');
  assert.match(layout, /url: "\/icon-192\.png", sizes: "192x192", type: "image\/png"/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', '..', 'public/icon-192.png')));
});
