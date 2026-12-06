const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
test('shared RPC client reloads a node cookie after rotation without restarting', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cipherscan-rpc-cookie-'));
  const cookie = path.join(directory, 'cookie');
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.headers.authorization);
    res.end(JSON.stringify({ result: 42, error: null }));
  });
  const oldUrl = process.env.ZEBRA_RPC_URL;
  const oldCookie = process.env.ZEBRA_RPC_COOKIE_FILE;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.ZEBRA_RPC_URL = `http://127.0.0.1:${server.address().port}`;
    process.env.ZEBRA_RPC_COOKIE_FILE = cookie;
    const { callZebraRPC } = require('../lib/zebra-rpc');
    for (const value of ['__cookie__:first', '__cookie__:second']) {
      fs.writeFileSync(cookie, value);
      assert.equal(await callZebraRPC('getblockcount'), 42);
    }
    assert.deepEqual(seen, ['__cookie__:first', '__cookie__:second'].map(value => 'Basic ' + Buffer.from(value).toString('base64')));
  } finally {
    if (oldUrl === undefined) delete process.env.ZEBRA_RPC_URL; else process.env.ZEBRA_RPC_URL = oldUrl;
    if (oldCookie === undefined) delete process.env.ZEBRA_RPC_COOKIE_FILE; else process.env.ZEBRA_RPC_COOKIE_FILE = oldCookie;
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true });
  }
});

test('shared RPC client caches unchanged cookie asynchronously and retries once on HTTP 401', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../lib/zebra-rpc.js'), 'utf8');
  assert.equal(source.includes('readFileSync'), false, 'zebra-rpc.js must not block the event loop with readFileSync');

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cipherscan-rpc-cache-'));
  const cookie = path.join(directory, 'cookie');
  fs.writeFileSync(cookie, '__cookie__:aaa111');

  let activeAuth = 'Basic ' + Buffer.from('__cookie__:aaa111').toString('base64');
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.headers.authorization);
    if (req.headers.authorization !== activeAuth) {
      res.statusCode = 401;
      res.end('Unauthorized');
      return;
    }
    res.end(JSON.stringify({ result: 99, error: null }));
  });

  const oldUrl = process.env.ZEBRA_RPC_URL;
  const oldCookie = process.env.ZEBRA_RPC_COOKIE_FILE;
  const origReadFile = fs.promises.readFile;
  const origStat = fs.promises.stat;
  let cookieReadCount = 0;

  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.ZEBRA_RPC_URL = `http://127.0.0.1:${server.address().port}`;
    process.env.ZEBRA_RPC_COOKIE_FILE = cookie;

    const rpc = require('../lib/zebra-rpc');
    rpc._resetCookieCache();

    fs.promises.readFile = async function patchedReadFile(target, ...rest) {
      if (target === cookie) cookieReadCount += 1;
      return origReadFile.call(this, target, ...rest);
    };

    // Three back-to-back calls with an unchanged cookie file should read it only once.
    assert.equal(await rpc.callZebraRPC('getblockcount'), 99);
    assert.equal(await rpc.callZebraRPC('getblockcount'), 99);
    assert.equal(await rpc.callZebraRPC('getblockcount'), 99);
    assert.equal(cookieReadCount, 1);

    // Simulate a same-length/same-mtime rotation where stat looks unchanged until HTTP 401 forces a reload.
    const frozenStat = await origStat.call(fs.promises, cookie, { bigint: true });
    fs.promises.stat = async function patchedStat(target, ...rest) {
      if (target === cookie) return frozenStat;
      return origStat.call(this, target, ...rest);
    };
    fs.writeFileSync(cookie, '__cookie__:bbb222');
    activeAuth = 'Basic ' + Buffer.from('__cookie__:bbb222').toString('base64');

    assert.equal(await rpc.callZebraRPC('getblockcount'), 99);
    assert.equal(cookieReadCount, 2, 'HTTP 401 must trigger a forced cookie reload');
    assert.equal(seen[seen.length - 2], 'Basic ' + Buffer.from('__cookie__:aaa111').toString('base64'));
    assert.equal(seen[seen.length - 1], activeAuth);
  } finally {
    fs.promises.readFile = origReadFile;
    fs.promises.stat = origStat;
    if (oldUrl === undefined) delete process.env.ZEBRA_RPC_URL; else process.env.ZEBRA_RPC_URL = oldUrl;
    if (oldCookie === undefined) delete process.env.ZEBRA_RPC_COOKIE_FILE; else process.env.ZEBRA_RPC_COOKIE_FILE = oldCookie;
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true });
  }
});
