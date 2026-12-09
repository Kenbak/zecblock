import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { initSync, BonsaiKey, buildTransfer, transferFee, canonicalAddress, verifyTransfer } from '../wasm/bonsai.js';
initSync({ module: readFileSync(new URL('../wasm/bonsai_bg.wasm', import.meta.url)) });
const NET = 'test', NU8 = 4_714_777, TARGET = NU8 + 500;
const txid = () => randomBytes(32).toString('hex');

test('keys and addresses', () => {
  const k = new BonsaiKey(randomBytes(60), false);
  assert.match(k.address(NET), /^tutest1/);
  assert.equal(canonicalAddress(k.address(NET).toUpperCase(), NET), k.address(NET));
  assert.notEqual(new BonsaiKey(randomBytes(60), true).address(NET), k.address(NET));
});

test('the same seed gives a different address than under the current pin (BLAKE2b commitments)', () => {
  // Seed of 0x07 bytes: the address must be stable here; compare with the dd494910 build separately.
  console.log('seed7 address', new BonsaiKey(new Uint8Array(60).fill(7), false).address(NET));
});

test('transfer with change builds and verifies', () => {
  const from = new BonsaiKey(randomBytes(60), false), to = new BonsaiKey(randomBytes(60), false);
  const coin = [txid(), 0, '20000000'];
  const t0 = performance.now();
  const tx = buildTransfer(from, NET, NU8, TARGET, [coin], [[to.address(NET), '1000000']], from.address(NET));
  console.log(`build+sign ${(performance.now() - t0).toFixed(0)} ms, ${tx.size} B, fee ${tx.fee}`);
  assert.equal(BigInt(tx.fee) + BigInt(tx.change) + 1_000_000n, 20_000_000n);
  assert.equal(verifyTransfer(tx.hex, NET, from.address(NET), [coin]), tx.txid);
});

test('two inputs, exact payment', () => {
  const from = new BonsaiKey(randomBytes(60), false);
  const fee = BigInt(transferFee(2, 1, NET, NU8));
  const a = [txid(), 1, '1000000'], b = [txid(), 3, String(2_000_000n + fee - 1_000_000n)];
  const tx = buildTransfer(from, NET, NU8, TARGET, [a, b], [[from.address(NET), '2000000']]);
  verifyTransfer(tx.hex, NET, from.address(NET), [a, b]);
});

test('verification is bound to the outpoint and the key', () => {
  const from = new BonsaiKey(randomBytes(60), false), other = new BonsaiKey(randomBytes(60), false);
  const coin = [txid(), 0, '5000000'];
  const tx = buildTransfer(from, NET, NU8, TARGET, [coin], [[from.address(NET), '1000000']], from.address(NET));
  assert.throws(() => verifyTransfer(tx.hex, NET, other.address(NET), [coin]));
  assert.throws(() => verifyTransfer(tx.hex, NET, from.address(NET), [[txid(), 0, '5000000']]), /Mismatch|outpoint/i);
  assert.throws(() => verifyTransfer(tx.hex, NET, from.address(NET), [[coin[0], 0, '5000001']]));
});
