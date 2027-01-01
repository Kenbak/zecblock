// Renders the raster brand icons from the Z-Cut geometry: node scripts/build-brand-icons.mjs
// The logotype and wordmark PNGs are separate artwork and are not touched here.
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const GOLD = '#F8BC21';
const GRAPHITE = '#0B0C0E';
const TOP = 'M4 0H60A4 4 0 0 1 64 4V37H36.7L50.5 14.5H0V4A4 4 0 0 1 4 0Z';
const BOTTOM = 'M60 64H4A4 4 0 0 1 0 60V27H27.3L13.5 49.5H64V60A4 4 0 0 1 60 64Z';

// Five equal 12-unit bands, so every edge lands on a whole pixel at 16, 32 and 48px.
const HINTED = 'M4 0H56A4 4 0 0 1 60 4V36H33.4L48.1 12H0V4A4 4 0 0 1 4 0Z';
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${GRAPHITE}"/><g transform="translate(12 12) scale(0.666666667)" fill="${GOLD}"><path d="${HINTED}"/><path d="${HINTED}" transform="rotate(180 30 30)"/></g></svg>\n`;

// The mark fills 600 of 1024, which also stays inside the maskable-icon safe circle.
const tile = mark => `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><rect width="1024" height="1024" fill="${GRAPHITE}"/><g transform="translate(212 212) scale(9.375)">${mark}</g></svg>\n`;
const avatar = tile(`<path d="${TOP}" fill="${GOLD}"/><path d="${BOTTOM}" fill="${GOLD}"/>`);
// Each stroke is clipped to its own shape, so half of the 8.4 units (4.2) shows, inside the edge.
const outline = (id, d) => `<clipPath id="${id}"><path d="${d}"/></clipPath><path d="${d}" clip-path="url(#${id})" fill="none" stroke="${GOLD}" stroke-width="8.4"/>`;
const dataAvatar = tile(outline('top', TOP) + outline('bottom', BOTTOM));

// Render from vector at the exact size: downsampling a larger image blurs the aligned edges.
const png = (svg, size) => {
  const width = Number(/width="(\d+)"/.exec(svg)[1]);
  return sharp(Buffer.from(svg), { density: 72 * size / width }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
};

function ico(frames) {
  const header = Buffer.alloc(6 + 16 * frames.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i;
    header[at] = size;
    header[at + 1] = size;
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...frames.map(frame => frame.data)]);
}

const frames = await Promise.all([16, 32, 48].map(async size => ({ size, data: await png(favicon, size) })));
await Promise.all([
  writeFile('public/brand/zecblock-favicon.svg', favicon),
  writeFile('public/brand/zecblock-avatar.svg', avatar),
  writeFile('public/brand/zecblock-data-avatar.svg', dataAvatar),
  writeFile('public/favicon.ico', ico(frames)),
  writeFile('public/favicon-32x32.png', frames[1].data),
  writeFile('public/favicon.png', await png(favicon, 512)),
  writeFile('public/icon-192.png', await png(avatar, 192)),
  writeFile('public/icon-512.png', await png(avatar, 512)),
  // Kept at its old URL because other sites may link to it.
  writeFile('public/logo.png', await png(avatar, 512)),
  writeFile('public/brand/zecblock-avatar.png', await png(avatar, 1024)),
  writeFile('public/brand/zecblock-data-avatar.png', await png(dataAvatar, 1024)),
]);
