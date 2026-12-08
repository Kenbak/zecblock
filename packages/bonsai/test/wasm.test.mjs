import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { initSync, BonsaiKey, buildTransfer, transferFee, canonicalAddress, verifyTransfer } from '../wasm/bonsai.js';

initSync({ module: readFileSync(new URL('../wasm/bonsai_bg.wasm', import.meta.url)) });

// Bonsai Testnet fork parameters (manifest 2026-12-08).
const NET = 'test';
const NU8 = 4_713_977;
const TARGET = NU8 + 500;
const txid = () => randomBytes(32).toString('hex');

test('key gives a 40-byte public key and a tutest1 address', () => {
  const key = new BonsaiKey(randomBytes(60), false);
  assert.equal(key.publicKey().length, 80);
  assert.equal(key.commitment().length, 64);
  const address = key.address(NET);
  assert.match(address, /^tutest1[02-9ac-hj-np-z]+$/);
  assert.equal(canonicalAddress(address.toUpperCase(), NET), address);
  assert.throws(() => canonicalAddress(address, 'main'));
  assert.throws(() => new BonsaiKey(randomBytes(59), false));
});

test('same seed gives the same key', () => {
  const seed = randomBytes(60);
  assert.equal(new BonsaiKey(seed, false).address(NET), new BonsaiKey(seed, false).address(NET));
  assert.notEqual(new BonsaiKey(seed, false).address(NET), new BonsaiKey(seed, true).address(NET));
});

test('fees follow ZIP 317 logical actions', () => {
  const one = BigInt(transferFee(1, 1, NET, NU8));
  const two = BigInt(transferFee(1, 2, NET, NU8));
  assert.equal(one % 5000n, 0n);
  assert.ok(one >= 50_000n && one < 400_000n, `fee ${one}`);
  assert.ok(two >= one);
});

test('builds and verifies a transfer with change', () => {
  const from = new BonsaiKey(randomBytes(60), false);
  const to = new BonsaiKey(randomBytes(60), false);
  const value = 20_000_000;
  const t0 = performance.now();
  const tx = buildTransfer(from, NET, NU8, TARGET, [[txid(), 0, String(value)]], [[to.address(NET), '1000000']], from.address(NET));
  const ms = performance.now() - t0;
  assert.equal(BigInt(tx.fee) + BigInt(tx.change) + 1_000_000n, BigInt(value));
  assert.equal(tx.changeIndex, 1);
  assert.equal(tx.hex.length / 2, tx.size);
  assert.equal(verifyTransfer(tx.hex, NET, from.address(NET), [String(value)]), tx.txid);
  console.log(`build+sign ${ms.toFixed(0)} ms, ${tx.size} bytes, fee ${tx.fee}`);
});

test('exact payment without change, and two inputs', () => {
  const from = new BonsaiKey(randomBytes(60), false);
  const fee = BigInt(transferFee(2, 1, NET, NU8));
  const pay = 3_000_000n;
  const total = pay + fee;
  const a = 1_000_000n;
  const tx = buildTransfer(from, NET, NU8, TARGET, [[txid(), 0, String(a)], [txid(), 3, String(total - a)]], [[from.address(NET), String(pay)]]);
  assert.equal(tx.changeIndex, -1);
  assert.equal(BigInt(tx.fee), fee);
  verifyTransfer(tx.hex, NET, from.address(NET), [String(a), String(total - a)]);
});

test('rejects bad requests', () => {
  const from = new BonsaiKey(randomBytes(60), false);
  const to = from.address(NET);
  assert.throws(() => buildTransfer(from, NET, NU8, TARGET, [[txid(), 0, '1000']], [[to, '900']], to), /cover/);
  assert.throws(() => buildTransfer(from, NET, NU8, TARGET, [[txid(), 0, '100000000']], [[to, '1000']]), /fee/);
  assert.throws(() => buildTransfer(from, NET, NU8, NU8 - 1, [[txid(), 0, '1000000']], [[to, '1000']], to), /NU8/);
  assert.throws(() => buildTransfer(from, NET, NU8, TARGET, [[txid(), 0, '1.5']], [[to, '1']], to));
  assert.throws(() => buildTransfer(from, NET, NU8, TARGET, [[txid(), 0, '1000000']], [['t1abc', '1']], to));
  // A signature over another key's coin does not verify.
  const other = new BonsaiKey(randomBytes(60), false);
  const tx = buildTransfer(from, NET, NU8, TARGET, [[txid(), 0, '5000000']], [[to, '1000000']], to);
  assert.throws(() => verifyTransfer(tx.hex, NET, other.address(NET), ['5000000']));
  assert.throws(() => verifyTransfer(tx.hex, NET, to, ['5000001']));
});
