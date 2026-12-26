import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { parseImage, measureImage, readArchived, parseEnvironment, assertImageRecipe } from '../scripts/attestation-image.mjs';
import store from '../lib/attestation-store.js';

const { images } = JSON.parse(await readFile(new URL('../data/attestation-build-inputs.json', import.meta.url)));
const endpoint = store.registry.find((entry) => entry.id === 'noir-mainnet');
const recipe = images[endpoint.id];

function cpio(files) {
  const parts = [];
  const pad = () => { const size = parts.reduce((sum, part) => sum + part.length, 0); parts.push(Buffer.alloc((4 - (size % 4)) % 4)); };
  for (const [name, body] of [...files, ['TRAILER!!!', '']]) {
    const data = Buffer.from(body);
    const fields = [1, 0o100644, 0, 0, 1, 1, data.length, 0, 0, 0, 0, name.length + 1, 0];
    parts.push(Buffer.from(`070701${fields.map((field) => field.toString(16).padStart(8, '0')).join('')}${name}\0`)); pad();
    parts.push(data); pad();
  }
  return Buffer.concat(parts);
}
function eif(sections) {
  const header = Buffer.alloc(548);
  header.write('.eif', 'latin1'); header.writeUInt16BE(4, 4); header.writeUInt16BE(sections.length, 26);
  const body = [];
  let offset = 548;
  sections.forEach(([kind, data], i) => {
    const head = Buffer.alloc(12); head.writeUInt16BE(kind); head.writeBigUInt64BE(BigInt(data.length), 4);
    header.writeBigUInt64BE(BigInt(offset), 28 + i * 8); header.writeBigUInt64BE(BigInt(data.length), 284 + i * 8);
    body.push(head, data); offset += 12 + data.length;
  });
  header.writeUInt32BE(crc32(Buffer.concat(body), crc32(header.subarray(0, 544))), 544);
  return Buffer.concat([header, ...body]);
}
const app = cpio([['rootfs/shim.env', 'ZIS_HUB=1.2.3.4:443\nZIS_DIAG=false\n'], ['rootfs/shim', 'binary']]);
const sections = [[1, Buffer.from('kernel')], [2, Buffer.from('cmdline')], [5, Buffer.from('{}')], [3, Buffer.from('boot')], [3, app]];

test('measurements are computed from the image contents, not from metadata', () => {
  const pcr = (data) => createHash('sha384').update(Buffer.alloc(48)).update(createHash('sha384').update(data).digest()).digest('hex');
  const pcrs = measureImage(parseImage(eif(sections)));
  assert.equal(pcrs.PCR0, pcr(Buffer.concat([Buffer.from('kernelcmdlineboot'), app])));
  assert.equal(pcrs.PCR1, pcr(Buffer.from('kernelcmdlineboot')));
  assert.equal(pcrs.PCR2, pcr(app));
  assert.deepEqual(measureImage(parseImage(eif(sections.with(2, [5, Buffer.from('{"changed":true}')])))), pcrs);
  assert.notEqual(measureImage(parseImage(eif(sections.with(0, [1, Buffer.from('other')])))).PCR0, pcrs.PCR0);
});
test('altered, signed, incomplete or padded images are rejected', () => {
  const image = eif(sections);
  const flipped = Buffer.from(image); flipped[flipped.length - 1] ^= 1;
  assert.throws(() => parseImage(flipped), /checksum/);
  assert.throws(() => parseImage(Buffer.concat([image, Buffer.from('extra')])), /Unexpected data/);
  assert.throws(() => parseImage(eif([...sections, [4, Buffer.from('signature')]])), /Unexpected EIF sections/);
  assert.throws(() => parseImage(eif(sections.slice(0, 4))), /Unexpected EIF sections/);
  assert.throws(() => parseImage(Buffer.from('not an image')), /Not an EIF/);
});
test('settings are read from the measured ramdisk and must match the reviewed inputs', () => {
  assert.deepEqual(parseEnvironment(readArchived(app, 'rootfs/shim.env')), { ZIS_HUB: '1.2.3.4:443', ZIS_DIAG: 'false' });
  assert.throws(() => readArchived(app, 'rootfs/missing'), /exactly one/);
  assert.throws(() => readArchived(cpio([['a', '1'], ['a', '2']]), 'a'), /exactly one/);
  assert.throws(() => parseEnvironment(Buffer.from('A=1\nA=2\n')), /Duplicate/);
  assert.deepEqual(assertImageRecipe(endpoint, recipe.app_source.commit, { ...recipe.environment }), recipe);
  assert.throws(() => assertImageRecipe(endpoint, 'a'.repeat(40), recipe.environment), /commit differs/);
  assert.throws(() => assertImageRecipe(endpoint, recipe.app_source.commit, { ...recipe.environment, ZIS_HUB: '1.2.3.4:443' }), /settings changed/);
  assert.throws(() => assertImageRecipe({ ...endpoint, sourceUrl: 'https://example.com/fork' }, recipe.app_source.commit, recipe.environment), /No pinned source/);
});
