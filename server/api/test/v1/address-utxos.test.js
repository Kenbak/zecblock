'use strict';

// GET /v1/addresses/:address/utxos: address classes, parameters, failure
// modes and the v1 envelope over the legacy handler. SQL semantics are
// covered against PostgreSQL in server/tests/address-utxos-postgres.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const createV1Router = require('../../v1');
const { decodeCursor, encodeCursor, outputScript, parseLimit, utxoPageSql, readAddressUtxos, AddressUtxoError, TOTALS_SQL, UNSPENT_INDEX } = require('../../lib/address-utxos');
const { transparentAddressScript, texToTransparentAddress } = require('../../lib/zcash-address');

const T1 = 't1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg';
const T3 = 't3cFfPt1Bcvgez9ZbMBFWeZsskxTkPzGCow';
const TXID = 'a'.repeat(64);

// A fake pool that answers the four reads of readAddressUtxos.
function fakePool({ rows, totals = { total_count: '3', total_value: '9007199254740993' }, balance = '0', tip = { height: 100, hash: 'tip', has_unspent_index: true }, fail } = {}) {
  const log = [];
  return {
    log,
    async connect() {
      return {
        async query(sql) {
          log.push(sql.trim().replace(/\s+/g, ' '));
          if (fail && fail(sql)) { const error = new Error('canceled'); error.code = '57014'; throw error; }
          if (sql.includes('FROM blocks')) return { rows: tip ? [tip] : [] };
          if (sql.includes('FROM addresses')) return { rows: balance === null ? [] : [{ balance }] };
          if (sql === TOTALS_SQL) return { rows: [totals] };
          if (sql.includes('WITH ')) return { rows };
          return { rows: [] };
        },
        release() { log.push('release'); },
      };
    },
  };
}

function utxoRow(height, vout, value, extra = {}) {
  return { txid: TXID, vout_index: vout, value, script_pubkey: '76A914' + '00'.repeat(20) + '88AC', script_type: 'pubkeyhash', block_height: String(height), is_coinbase: false, ...extra };
}

// Base58Check written independently of the API's decoder.
function encodeAddress(version, hash) {
  const { createHash } = require('node:crypto');
  const payload = Buffer.concat([Buffer.from(version, 'hex'), hash]);
  const checksum = createHash('sha256').update(createHash('sha256').update(payload).digest()).digest().subarray(0, 4);
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let number = BigInt(`0x${Buffer.concat([payload, checksum]).toString('hex')}`);
  let encoded = '';
  while (number > 0n) { encoded = alphabet[Number(number % 58n)] + encoded; number /= 58n; }
  return encoded;
}

test('standard scripts are derived exactly from t1/t3/tm/t2 and TEX addresses', () => {
  const hash = Buffer.from('0123456789abcdef0123456789abcdef01234567', 'hex');
  const h = hash.toString('hex');
  const cases = [
    ['1cb8', 't1', 'pubkeyhash', `76a914${h}88ac`],
    ['1cbd', 't3', 'scripthash', `a914${h}87`],
    ['1d25', 'tm', 'pubkeyhash', `76a914${h}88ac`],
    ['1cba', 't2', 'scripthash', `a914${h}87`],
  ];
  for (const [version, prefix, scriptType, scriptPubKey] of cases) {
    const address = encodeAddress(version, hash);
    assert(address.startsWith(prefix), address);
    assert.deepEqual(transparentAddressScript(address), { scriptType, scriptPubKey });
  }
  // A real mainnet P2PKH address: OP_DUP OP_HASH160 <20 bytes> OP_EQUALVERIFY OP_CHECKSIG.
  assert.match(transparentAddressScript(T1).scriptPubKey, /^76a914[0-9a-f]{40}88ac$/);
  assert.match(transparentAddressScript(T3).scriptPubKey, /^a914[0-9a-f]{40}87$/);
  // TEX resolves to the P2PKH address of the same key hash, hence the P2PKH script.
  const { bech32m } = require('bech32');
  for (const [hrp, version] of [['tex', '1cb8'], ['textest', '1d25']]) {
    const transparent = texToTransparentAddress(bech32m.encode(hrp, bech32m.toWords(hash)));
    assert.equal(transparent, encodeAddress(version, hash));
    assert.equal(transparentAddressScript(transparent).scriptPubKey, `76a914${h}88ac`);
  }
  for (const bad of ['t1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGh', 'zcU1Cd6zYyZCd2VJF8yKgmzjxdiiU1rgTTjEwoN1CGUWCziPkUTXUjXmX7TMqdMNsTfuiGN1jQoVN4kGxUR4sAPN4XZ7pxb', 'u1abc', '']) {
    assert.equal(transparentAddressScript(bad), null, bad);
  }
});

test('stored scripts win; derivation only fills a missing P2PKH/P2SH script of the matching kind', () => {
  const p2pkh = transparentAddressScript(T1);
  const p2sh = transparentAddressScript(T3);
  // Derived equals stored for rows that have both.
  assert.deepEqual(outputScript({ script_pubkey: p2pkh.scriptPubKey, script_type: 'pubkeyhash' }, p2pkh), { scriptPubKey: p2pkh.scriptPubKey, scriptPubKeySource: 'stored' });
  assert.deepEqual(outputScript({ script_pubkey: null, script_type: 'pubkeyhash' }, p2pkh), { scriptPubKey: p2pkh.scriptPubKey, scriptPubKeySource: 'derived' });
  assert.deepEqual(outputScript({ script_pubkey: null, script_type: 'scripthash' }, p2sh), { scriptPubKey: p2sh.scriptPubKey, scriptPubKeySource: 'derived' });
  assert.deepEqual(outputScript({ script_pubkey: 'AB12', script_type: 'nonstandard' }, p2pkh), { scriptPubKey: 'ab12', scriptPubKeySource: 'stored' });
  const none = { scriptPubKey: null, scriptPubKeySource: null };
  for (const type of ['pubkey', 'multisig', 'nonstandard', 'nulldata', null, 'scripthash']) {
    assert.deepEqual(outputScript({ script_pubkey: null, script_type: type }, p2pkh), none, String(type));
  }
  assert.deepEqual(outputScript({ script_pubkey: null, script_type: 'pubkeyhash' }, p2sh), none);
  assert.deepEqual(outputScript({ script_pubkey: 'zz', script_type: 'pubkeyhash' }, null), none);
});

async function withNetwork(name, fn) {
  const previous = process.env.NETWORK;
  process.env.NETWORK = name;
  try { return await fn(); } finally { if (previous === undefined) delete process.env.NETWORK; else process.env.NETWORK = previous; }
}

async function startLegacy(pool) {
  delete require.cache[require.resolve('../../routes/address')];
  const router = require('../../routes/address');
  const app = express();
  app.locals.pool = pool;
  app.use(router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('limit and cursor parsing is strict and cursors are bound to the address', () => {
  assert.equal(parseLimit(undefined), 100);
  assert.equal(parseLimit('1'), 1);
  assert.equal(parseLimit('1000'), 1000);
  for (const bad of ['0', '1001', '01', '1.5', '-1', 'abc', '', '10000']) assert.throws(() => parseLimit(bad), { code: 'UTXO_LIMIT_INVALID' }, bad);
  const cursor = encodeCursor(T1, { block_height: '42', txid: TXID, vout_index: 7 });
  assert.deepEqual(decodeCursor(cursor, T1), { txid: TXID, vout: 7 });
  assert.equal(decodeCursor(undefined, T1), null);
  assert.throws(() => decodeCursor(cursor, T3), { code: 'UTXO_CURSOR_INVALID' });
  const forge = payload => Buffer.from(JSON.stringify(payload)).toString('base64url');
  const good = JSON.parse(Buffer.from(cursor, 'base64url').toString());
  for (const bad of ['', 'not base64!', 'x'.repeat(513), forge({ ...good, o: -1 }), forge({ ...good, t: 'A'.repeat(64) }),
    forge({ ...good, extra: 1 }), forge({ ...good, v: 3 }), forge({ ...good, h: 1 }), forge([1]), Buffer.from('{').toString('base64url')]) {
    assert.throws(() => decodeCursor(bad, T1), { code: 'UTXO_CURSOR_INVALID', message: 'cursor is invalid for this address' }, bad);
  }
  // A cursor of the first (newest-first) version is refused with its own message.
  const v1 = forge({ v: 1, a: good.a, h: 42, i: 3, t: TXID, o: 7 });
  assert.throws(() => decodeCursor(v1, T1), { code: 'UTXO_CURSOR_INVALID', message: /earlier version.*without a cursor/ });
});

test('page SQL is parameterized, keyset on (txid, vout), one lookahead row, and joins only the page', () => {
  const address = "t1'; DROP TABLE x; --";
  for (const indexed of [true, false]) {
    const first = utxoPageSql({ address, cursor: null, limit: 50, indexed });
    assert(!first.sql.includes('DROP TABLE'));
    assert.deepEqual(first.params, [address, 51]);
    // No "cursor IS NULL OR" branch: the first page has no cursor predicate at all.
    assert.doesNotMatch(first.sql, /\$3|IS NULL OR/);
    const next = utxoPageSql({ address, cursor: { txid: TXID, vout: 4 }, limit: 50, indexed });
    assert.deepEqual(next.params, [address, 51, TXID, 4]);
    assert.match(next.sql, /AND \(o\.txid, o\.vout_index\) > \(\$3::text, \$4::integer\)/);
    for (const { sql } of [first, next]) {
      assert.match(sql, /o\.address = \$1 AND o\.address IS NOT NULL AND o\.spent = false/);
      assert.match(sql, /FROM page\s+LEFT JOIN transactions t ON t\.txid = page\.txid/);
      assert.match(sql, /ORDER BY page\.txid, page\.vout_index$/);
      // transactions is joined only after LIMIT, never inside the candidate scan.
      assert.equal(sql.match(/transactions/g).length, 1);
    }
  }
  // Without the partial index, candidates are materialized before ordering.
  assert.match(utxoPageSql({ address, cursor: null, limit: 1, indexed: false }).sql, /candidates AS MATERIALIZED/);
  assert.doesNotMatch(utxoPageSql({ address, cursor: null, limit: 1, indexed: true }).sql, /MATERIALIZED/);
  // Totals match the partial index predicate and do not join.
  assert.match(TOTALS_SQL, /address = \$1 AND address IS NOT NULL AND spent = false/);
  assert.doesNotMatch(TOTALS_SQL, /JOIN/);
  assert.equal(UNSPENT_INDEX, 'idx_tx_outputs_unspent_by_address');
});

test('reader maps exact values, confirmations, scripts and lookahead; fails closed on mismatch and timeouts', async () => {
  const rows = [utxoRow(100, 1, '9007199254740990'), utxoRow(99, 2, '2', { is_coinbase: true, script_pubkey: null, script_type: 'pubkey' }), utxoRow(1, 3, '1', { script_pubkey: 'zz' })];
  const pool = fakePool({ rows, balance: '9007199254740993' });
  const result = await readAddressUtxos(pool, { address: T1, limit: 2, cursor: null });
  assert.deepEqual(result.utxos, [
    { txid: TXID, vout: 1, valueZat: '9007199254740990', height: 100, confirmations: 1, coinbase: false, scriptPubKey: '76a914' + '00'.repeat(20) + '88ac', scriptPubKeySource: 'stored' },
    { txid: TXID, vout: 2, valueZat: '2', height: 99, confirmations: 2, coinbase: true, scriptPubKey: null, scriptPubKeySource: null },
  ]);
  assert.equal(result.totalValueZat, '9007199254740993');
  assert.equal(result.totalCount, 3);
  assert.equal(result.basis, 'confirmed');
  assert.equal(result.pagination.hasNext, true);
  assert.deepEqual(decodeCursor(result.pagination.nextCursor, T1), { txid: TXID, vout: 2 });
  assert.deepEqual(pool.log.slice(0, 2), ['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', 'SET LOCAL statement_timeout = 6000']);
  // Tip (with the index probe), balance, totals and page, all before COMMIT.
  assert.equal(pool.log.indexOf('COMMIT'), 6);
  assert.match(pool.log[2], new RegExp(`to_regclass\\('${UNSPENT_INDEX}'\\).*indisvalid.*FROM blocks`));
  assert.match(pool.log[3], /FROM addresses/);
  assert.match(pool.log[4], /COUNT\(\*\)/);
  assert.match(pool.log[5], /^WITH page AS/);
  // Same results through the fallback plan when the index is absent.
  const fallback = fakePool({ rows, balance: '9007199254740993', tip: { height: 100, hash: 'tip', has_unspent_index: false } });
  assert.deepEqual(await readAddressUtxos(fallback, { address: T1, limit: 2, cursor: null }), result);
  assert.match(fallback.log[5], /candidates AS MATERIALIZED/);
  assert.equal(pool.log.at(-1), 'release');

  // Empty address: totals row with no page row.
  const empty = await readAddressUtxos(fakePool({ rows: [], totals: { total_count: '0', total_value: '0' }, balance: null }), { address: T1, limit: 10, cursor: null });
  assert.deepEqual([empty.totalCount, empty.totalValueZat, empty.utxos, empty.pagination.nextCursor], [0, '0', [], null]);

  await assert.rejects(readAddressUtxos(fakePool({ rows, balance: '1' }), { address: T1, limit: 2, cursor: null }), { code: 'UTXO_INCONSISTENT', status: 503 });
  // A listed row with no canonical transaction, or above the snapshot tip, fails closed.
  for (const bad of [{ block_height: null }, { block_height: '101' }]) {
    const odd = [rows[0], utxoRow(0, 9, '1', bad)];
    await assert.rejects(readAddressUtxos(fakePool({ rows: odd, balance: '9007199254740993' }), { address: T1, limit: 5, cursor: null }), { code: 'UTXO_INCONSISTENT', status: 503 });
  }
  await assert.rejects(readAddressUtxos(fakePool({ rows, tip: null }), { address: T1, limit: 2, cursor: null }), { code: 'UTXO_UNAVAILABLE', status: 503 });
  const slow = fakePool({ rows, fail: sql => sql === TOTALS_SQL });
  await assert.rejects(readAddressUtxos(slow, { address: T1, limit: 2, cursor: null }), err => err instanceof AddressUtxoError && err.code === 'UTXO_SET_TOO_LARGE' && err.status === 503);
  assert.deepEqual(slow.log.slice(-2), ['ROLLBACK', 'release']);
});

test('address summaries validate checksums before rejecting the other network without SQL', async t => {
  const { bech32, bech32m } = require('bech32');
  const encode = (hrp, codec = bech32m) => codec.encode(hrp, codec.toWords(Buffer.alloc(20)));
  const tm = 'tm9iMLAuYMzJ6jtFLcA7rzUmfreGuKvr7Ma';
  const sprout = 'zcU1Cd6zYyZCd2VJF8yKgmzjxdiiU1rgTTjEwoN1CGUWCziPkUTXUjXmX7TMqdMNsTfuiGN1jQoVN4kGxUR4sAPN4XZ7pxb';
  const main = [T1, T3, sprout, encode('tex'), encode('u'), encode('zs', bech32), encode('tu')];
  const testnet = [tm, encodeAddress('1cba', Buffer.alloc(20)), encode('textest'), encode('utest'),
    encode('ztestsapling', bech32), encode('tutest'), encode('turegtest')];
  const pool = fakePool({ rows: [] });
  const { server, base } = await startLegacy(pool);
  t.after(() => server.close());
  for (const network of ['mainnet', 'testnet', 'crosslink', 'regtest']) {
    await withNetwork(network, async () => {
      const other = network === 'mainnet' ? 'testnet' : 'mainnet';
      const serving = network === 'crosslink' ? 'crosslink-testnet' : network;
      for (const address of other === 'testnet' ? testnet : main) {
        const response = await fetch(`${base}/api/address/${address}`);
        assert.equal(response.status, 400, address);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(await response.json(), {
          code: 'ADDRESS_WRONG_NETWORK',
          error: `This address belongs to ${address.startsWith('turegtest1') ? 'regtest' : other}; this API serves ${serving}.`,
        });
      }
      const invalid = network === 'mainnet' ? tm : T1;
      assert.equal((await fetch(`${base}/api/address/${invalid.slice(0, -1)}x`)).status, 404);
      const local = network === 'mainnet' ? encode('u') : encode('utest');
      assert.equal((await fetch(`${base}/api/address/${local}`)).status, 200);
    });
  }
  assert.equal(pool.log.length, 0);
});

test('legacy route rejects non-transparent, wrong-network and malformed addresses with 400 before any query', async () => {
  const pool = fakePool({ rows: [] });
  const { server, base } = await startLegacy(pool);
  try {
    await withNetwork('mainnet', async () => {
      const cases = [
        ['u1qqqqqqqqqqqqqqqqqqqq', 'UTXO_ADDRESS_UNSUPPORTED', /Unified/],
        ['zs1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq', 'UTXO_ADDRESS_UNSUPPORTED', /Shielded/],
        ['zcU1Cd6zYyZCd2VJF8yKgmzjxdiiU1rgTTjEwoN1CGUWCziPkUTXUjXmX7TMqdMNsTfuiGN1jQoVN4kGxUR4sAPN4XZ7pxb', 'UTXO_ADDRESS_UNSUPPORTED', /Shielded/],
        ['tu1qqqqqqqqqqqqqqqqqqqqqqqqqq', 'UTXO_ADDRESS_UNSUPPORTED', /Post-quantum/],
        ['tmBsTi2xWTjUdEXnuTceL7fecEQKeWaPDJd', 'UTXO_ADDRESS_WRONG_NETWORK', /testnet/],
        ['textest1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq', 'UTXO_ADDRESS_WRONG_NETWORK', /another network/],
        ['t1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGh', 'UTXO_ADDRESS_INVALID', /Invalid transparent/],
        ['tex1notvalid', 'UTXO_ADDRESS_INVALID', /Invalid TEX/],
        ['bitcoin', 'UTXO_ADDRESS_INVALID', /Invalid transparent/],
      ];
      for (const [address, code, message] of cases) {
        const response = await fetch(`${base}/api/address/${address}/utxos`);
        const body = await response.json();
        assert.equal(response.status, 400, address);
        assert.equal(body.code, code, address);
        assert.match(body.error, message, address);
        assert.equal(response.headers.get('cache-control'), 'no-store');
      }
      for (const query of ['limit=0', 'limit=1001', 'limit=ten', 'cursor=%2F%2F']) {
        const response = await fetch(`${base}/api/address/${T1}/utxos?${query}`);
        assert.equal(response.status, 400, query);
      }
    });
    await withNetwork('testnet', async () => {
      const response = await fetch(`${base}/api/address/${T1}/utxos`);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).code, 'UTXO_ADDRESS_WRONG_NETWORK');
    });
    assert.equal(pool.log.length, 0, 'no database work for rejected input');
  } finally {
    server.close();
  }
});

test('TEX addresses list the P2PKH outputs they encode and report both forms', async () => {
  const { bech32m } = require('bech32');
  // The TEX form of T1: the same 20-byte key hash under HRP tex.
  const { texToTransparentAddress } = require('../../lib/zcash-address');
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n = 0n; for (const c of T1) n = n * 58n + BigInt(alphabet.indexOf(c));
  const hash = Buffer.from(n.toString(16).padStart(52, '0'), 'hex').subarray(2, 22);
  const tex = bech32m.encode('tex', bech32m.toWords(hash));
  assert.equal(texToTransparentAddress(tex), T1);
  const pool = fakePool({ rows: [], totals: { total_count: '0', total_value: '0' } });
  const { server, base } = await startLegacy(pool);
  try {
    await withNetwork('mainnet', async () => {
      const response = await fetch(`${base}/api/address/${tex}/utxos`);
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.address, tex);
      assert.equal(body.transparentAddress, T1);
    });
  } finally { server.close(); }
});

test('v1 wraps UTXOs in the envelope with exact zatoshi strings and relays cache and problem semantics', async t => {
  const rows = [utxoRow(100, 1, '9007199254740990'), utxoRow(99, 0, '3')];
  const legacy = await startLegacy(fakePool({ rows, balance: '9007199254740993' }));
  const router = createV1Router({ API_V1_ENABLED: 'true', API_V1_LAUNCHED: 'true', NEXT_PUBLIC_NETWORK: 'mainnet', V1_INTERNAL_SERVICE_KEY: 'internal-only', V1_INTERNAL_API_BASE_URL: legacy.base });
  const app = express(); app.use('/v1', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { router.__stopRateLimiters(); server.closeAllConnections(); legacy.server.closeAllConnections(); server.close(); legacy.server.close(); });
  await withNetwork('mainnet', async () => {
    const ok = await fetch(`${base}/v1/addresses/${T1}/utxos?limit=5`);
    const body = await ok.json();
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'public, max-age=10');
    assert.equal(body.meta.units.authoritativeMonetary, 'zatoshi');
    assert.equal(body.data.address, T1);
    assert.equal(body.data.basis, 'confirmed');
    assert.equal(body.data.totalValueZat, '9007199254740993');
    assert.deepEqual(body.data.utxos.map(u => u.valueZat), ['9007199254740990', '3']);
    assert.deepEqual(body.data.utxos.map(u => u.scriptPubKeySource), ['stored', 'stored']);
    assert.equal(Object.hasOwn(body.data, 'success'), false);

    const unknown = await fetch(`${base}/v1/addresses/${T1}/utxos?includeUnconfirmed=true`);
    assert.equal(unknown.status, 400);
    assert.equal(unknown.headers.get('content-type'), 'application/problem+json; charset=utf-8');

    const wrong = await fetch(`${base}/v1/addresses/tm9iMLAuYMzJ6jtFLcA7rzUmfreGuKvr7Ma`);
    assert.equal(wrong.status, 400);
    assert.equal((await wrong.json()).code, 'ADDRESS_WRONG_NETWORK');
    assert.equal(wrong.headers.get('cache-control'), 'no-store');

    const unified = await fetch(`${base}/v1/addresses/u1abc/utxos`);
    const problem = await unified.json();
    assert.equal(unified.status, 400);
    assert.equal(problem.type, 'https://zecblock.com/docs#error-validation-error');
    assert.match(problem.detail, /Unified addresses are not supported/);
    assert.equal(unified.headers.get('cache-control'), 'no-store');
  });
});
