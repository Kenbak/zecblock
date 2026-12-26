#!/usr/bin/env node
// Offline build tooling only: never imported by the observer or public API.
// For enclaves built without Caution: measures a rebuilt Nitro image (EIF)
// itself instead of trusting numbers printed by the operator's build scripts.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32 } from 'node:zlib';
import { observeEndpoint } from '../lib/attestation-verifier.mjs';
import { baselineFromPublished, canonical, sha256 } from './attestation-baseline.mjs';
import store from '../lib/attestation-store.js';

const recipes = JSON.parse(await readFile(new URL('../data/attestation-build-inputs.json', import.meta.url))).images;
const HEADER = 548;
const KINDS = { 1: 'kernel', 2: 'cmdline', 3: 'ramdisk', 4: 'signature', 5: 'metadata' };
const KEYS = ['PCR0', 'PCR1', 'PCR2'];

// Layout: aws-nitro-enclaves-image-format, EIF version 4, big endian.
export function parseImage(image) {
  if (image.length < HEADER || image.toString('latin1', 0, 4) !== '.eif' || image.readUInt16BE(4) !== 4) throw new Error('Not an EIF v4 image');
  const count = image.readUInt16BE(26);
  if (!count || count > 32) throw new Error('Invalid EIF section count');
  const sections = [];
  let next = HEADER;
  for (let i = 0; i < count; i += 1) {
    const offset = Number(image.readBigUInt64BE(28 + i * 8));
    const size = Number(image.readBigUInt64BE(284 + i * 8));
    // Contiguous sections leave no room for unmeasured bytes.
    if (offset !== next || offset + 12 + size > image.length) throw new Error('Invalid EIF section layout');
    const kind = KINDS[image.readUInt16BE(offset)];
    if (!kind || Number(image.readBigUInt64BE(offset + 4)) !== size) throw new Error('Invalid EIF section');
    next = offset + 12 + size;
    sections.push({ kind, data: image.subarray(offset + 12, next) });
  }
  if (next !== image.length) throw new Error('Unexpected data after the EIF sections');
  if (crc32(image.subarray(HEADER), crc32(image.subarray(0, HEADER - 4))) !== image.readUInt32BE(HEADER - 4)) throw new Error('EIF checksum mismatch');
  const of = (kind) => sections.filter((section) => section.kind === kind).map((section) => section.data);
  if (of('signature').length || of('kernel').length !== 1 || of('cmdline').length !== 1 || of('ramdisk').length < 2) throw new Error('Unexpected EIF sections');
  return { kernel: of('kernel')[0], cmdline: of('cmdline')[0], ramdisks: of('ramdisk') };
}

export function measureImage({ kernel, cmdline, ramdisks }) {
  const pcr = (...parts) => {
    const digest = createHash('sha384');
    for (const part of parts) digest.update(part);
    return createHash('sha384').update(Buffer.alloc(48)).update(digest.digest()).digest('hex');
  };
  return { PCR0: pcr(kernel, cmdline, ...ramdisks), PCR1: pcr(kernel, cmdline, ramdisks[0]), PCR2: pcr(...ramdisks.slice(1)) };
}

// Reads one file from an uncompressed newc cpio ramdisk.
export function readArchived(archive, wanted) {
  const found = [];
  for (let at = 0; ;) {
    if (archive.toString('latin1', at, at + 6) !== '070701') throw new Error('Unsupported ramdisk format');
    const field = (index) => Number.parseInt(archive.toString('latin1', at + 6 + index * 8, at + 14 + index * 8), 16);
    const [size, nameSize] = [field(6), field(11)];
    const name = archive.toString('utf8', at + 110, at + 110 + nameSize - 1);
    const start = (at + 110 + nameSize + 3) & ~3;
    if (!Number.isInteger(size) || start + size > archive.length) throw new Error('Truncated ramdisk');
    if (name === 'TRAILER!!!') break;
    if (name === wanted) found.push(archive.subarray(start, start + size));
    at = (start + size + 3) & ~3;
  }
  if (found.length !== 1) throw new Error(`Expected exactly one ${wanted}`);
  return found[0];
}

export function parseEnvironment(raw) {
  const entries = raw.toString('utf8').trimEnd().split('\n').map((line) => {
    const at = line.indexOf('=');
    if (at < 1) throw new Error('Invalid measured environment');
    return [line.slice(0, at), line.slice(at + 1)];
  });
  if (new Set(entries.map(([key]) => key)).size !== entries.length) throw new Error('Duplicate measured setting');
  return Object.fromEntries(entries);
}

export function assertImageRecipe(endpoint, commit, environment) {
  const recipe = recipes?.[endpoint.id];
  if (!recipe || !endpoint.sourceUrl || recipe.app_source.urls.length !== 1 || recipe.app_source.urls[0] !== endpoint.sourceUrl) throw new Error('No pinned source mapping; review the operator build inputs first');
  if (commit !== recipe.app_source.commit) throw new Error('Source commit differs from the pinned build inputs');
  // Settings decide where wallet traffic goes, so a change always needs review.
  if (canonical(environment) !== canonical(recipe.environment)) throw new Error('Measured settings changed; review and pin the new inputs before rebuilding');
  return recipe;
}

export async function main([id, imagePath, checkout, describePath, output, referenceUrl]) {
  if (!referenceUrl) throw new Error('ENDPOINT IMAGE.eif APP_CHECKOUT NITRO_CLI_DESCRIBE.json NEW_OUTPUT_DIR EVIDENCE_HTTPS_URL');
  const endpoint = store.registry.find((entry) => entry.id === id);
  if (!endpoint) throw new Error('Unknown endpoint');
  const outputDir = resolve(output);
  await mkdir(outputDir, { recursive: false });
  const save = (name, value) => writeFile(join(outputDir, name), `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });

  const image = await readFile(imagePath);
  const parsed = parseImage(image);
  const pcrs = measureImage(parsed);
  const recipe = recipes?.[id];
  if (!recipe) throw new Error('No pinned build inputs');
  const environment = parseEnvironment(readArchived(parsed.ramdisks.at(-1), recipe.environmentFile));
  const git = (...args) => execFileSync('git', ['-C', resolve(checkout), ...args], { maxBuffer: 256 * 1024 * 1024 });
  const commit = git('rev-parse', 'HEAD').toString().trim();
  assertImageRecipe(endpoint, commit, environment);
  // Second opinion from AWS's own reader, run next to the build.
  const described = JSON.parse(await readFile(describePath, 'utf8'));
  if (described.CheckCRC !== true || KEYS.some((key) => described.Measurements?.[key] !== pcrs[key])) throw new Error('nitro-cli disagrees with the measured image');

  const manifest = { app_source: recipe.app_source, upstream_source: recipe.upstream_source, build: recipe.build, environment, imageSha256: sha256(image) };
  await save('built-manifest.json', manifest);
  await save('nitro-cli-describe.json', described);
  await save('measurements.json', pcrs);
  const baseline = { ...baselineFromPublished(endpoint, { sourceUrl: endpoint.sourceUrl, commit, pcrs }, referenceUrl), authority: 'reproduced' };
  const observation = await observeEndpoint({ ...endpoint, baseline });
  if (observation.evidence !== 'verified' || observation.tlsBinding !== 'matched' || observation.release !== 'reproduced_match') {
    throw new Error(`Live endpoint does not match the rebuilt image: ${observation.errorCode || observation.release}`);
  }
  await save('candidate.json', { version: 1, endpointId: id, hostname: endpoint.hostname, sourceUrl: endpoint.sourceUrl, baseline, observation,
    evidence: { method: 'image', imageSha256: sha256(image), sourceArchiveSha256: sha256(git('archive', '--format=tar.gz', commit)), manifestSha256: sha256(canonical(manifest)) },
    activation: 'Review build evidence, then copy baseline into the registry; this job cannot publish or activate a release.' });
  console.log(JSON.stringify({ pcrs, release: observation.release }, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
