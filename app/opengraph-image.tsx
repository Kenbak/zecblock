import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getBaseUrl, getNetwork } from '@/lib/seo';
import { isBonsaiTestnet } from '@/lib/network';

const COPY = {
  mainnet: { headline: ['A clearer view', 'of Zcash.'], descriptor: 'Zcash blockchain explorer', label: null },
  testnet: { headline: ['The Zcash', 'testnet explorer.'], descriptor: 'Blocks, transactions, TAZ', label: 'TESTNET' },
  'crosslink-testnet': { headline: ['The Crosslink', 'testnet explorer.'], descriptor: 'Finality and staking', label: 'CROSSLINK' },
} as const;

const BONSAI_TESTNET_COPY = { headline: ['The Zcash Bonsai', 'Testnet explorer.'], descriptor: 'Blocks, transactions, TAZ', label: 'BONSAI TESTNET' } as const;
// The Bonsai Testnet card marks post-quantum with the site's hexagon and its
// post-quantum green instead of the gold block.
const PQ_GREEN = '#34E0A1';

const network = getNetwork();
const bonsai = isBonsaiTestnet();
const copy = bonsai ? BONSAI_TESTNET_COPY : COPY[network];
const host = new URL(getBaseUrl()).host;

export const alt = `ZecBlock — ${copy.headline.join(' ')} ${copy.descriptor}.`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

// The homepage block-grid motif. Satori has no CSS grid or masks, so the
// edge fade is computed per cell from its distance to the gold block.
const CELL = 56;
const STEP = 76;
const GRID_LEFT = 800;
const GRID_TOP = 49;
const COLS = 6;
const ROWS = 7;
const GOLD = { col: 2, row: 3 };

function cellOpacity(col: number, row: number): number {
  const distance = Math.hypot(col - GOLD.col, (row - GOLD.row) * 1.2);
  return Math.max(0.12, 1 - distance / 4.2);
}

export default async function OpenGraphImage() {
  // Next also imports this module for page metadata. Only the image handler
  // should read assets, which are not included in ordinary page-function bundles.
  const [geistData, monoData, logoData] = await Promise.all([
    readFile(join(process.cwd(), 'assets/og/Geist-Medium.ttf')),
    readFile(join(process.cwd(), 'assets/og/GeistMono-Medium.ttf')),
    // Dark share card, so use the white-lettering logotype.
    readFile(join(process.cwd(), 'public/brand/zecblock-logotype.png')),
  ]);

  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', background: '#0B0C0E', fontFamily: 'Geist' }}>
      {Array.from({ length: ROWS * COLS }, (_, i) => {
        const col = i % COLS;
        const row = Math.floor(i / COLS);
        const isGold = col === GOLD.col && row === GOLD.row;
        if (isGold && bonsai) {
          return (
            <svg key={i} width={CELL + 20} height={CELL + 20} viewBox="0 0 24 24"
              style={{ position: 'absolute', left: GRID_LEFT + col * STEP - 10, top: GRID_TOP + row * STEP - 10 }}>
              <path d="M2.5 12l4.75-8.2h9.5L21.5 12l-4.75 8.2h-9.5z" fill={PQ_GREEN} />
            </svg>
          );
        }
        if (isGold) {
          return (
            <svg key={i} width={CELL} height={CELL} viewBox="0 0 64 64"
              style={{ position: 'absolute', left: GRID_LEFT + col * STEP, top: GRID_TOP + row * STEP }}>
              <path d="M4 0H60A4 4 0 0 1 64 4V37H36.7L50.5 14.5H0V4A4 4 0 0 1 4 0Z" fill="#F8BC21" />
              <path d="M60 64H4A4 4 0 0 1 0 60V27H27.3L13.5 49.5H64V60A4 4 0 0 1 60 64Z" fill="#F8BC21" />
            </svg>
          );
        }
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: GRID_LEFT + col * STEP,
              top: GRID_TOP + row * STEP,
              width: CELL,
              height: CELL,
              border: '1.5px solid #484D54',
              opacity: cellOpacity(col, row),
            }}
          />
        );
      })}
      <div style={{ position: 'absolute', left: 80, top: 80, bottom: 76, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          {/* Supplied identity is embedded unchanged. */}
          <img src={`data:image/png;base64,${logoData.toString('base64')}`} alt="" width={258} height={60} />
          {copy.label && (
            <span style={{ marginLeft: 24, padding: '4px 12px', border: '1.5px solid #484D54', borderRadius: 4, fontFamily: 'Geist Mono', fontSize: 20, letterSpacing: 2, color: '#9CA4B0' }}>{copy.label}</span>
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {copy.headline.map((line) => (
            <div key={line} style={{ fontSize: 92, lineHeight: 1.04, letterSpacing: -3.5, color: '#F1F3F5' }}>{line}</div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', marginTop: 40, fontFamily: 'Geist Mono', fontSize: network === 'mainnet' ? 26 : 22, color: '#9CA4B0' }}>
            {bonsai && <span style={{ color: PQ_GREEN, marginRight: 16 }}>Post-quantum</span>}
            {bonsai && <span style={{ marginRight: 16, color: '#484D54' }}>·</span>}
            <span>{copy.descriptor}</span>
            <span style={{ margin: '0 16px', color: '#484D54' }}>·</span>
            <span style={{ color: '#F1F3F5' }}>{host}</span>
          </div>
        </div>
      </div>
    </div>,
    {
      ...size,
      fonts: [
        { name: 'Geist', data: geistData, weight: 500, style: 'normal' },
        { name: 'Geist Mono', data: monoData, weight: 500, style: 'normal' },
      ],
    },
  );
}
