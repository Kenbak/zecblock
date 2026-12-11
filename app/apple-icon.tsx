import { ImageResponse } from 'next/og';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

/**
 * Home-screen tile: the gold Z-Cut mark sitting on the app's canvas, not a
 * full-bleed gold rectangle. iOS composites transparency unpredictably and
 * applies its own corner radius, so the tile is opaque and square-cornered.
 */
export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          width: '100%',
          height: '100%',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#0B0C0E',
        }}
      >
        <svg width={94} height={94} viewBox="0 0 64 64">
          <path d="M4 0H60A4 4 0 0 1 64 4V37H36.7L50.5 14.5H0V4A4 4 0 0 1 4 0Z" fill="#F8BC21" />
          <path d="M60 64H4A4 4 0 0 1 0 60V27H27.3L13.5 49.5H64V60A4 4 0 0 1 60 64Z" fill="#F8BC21" />
        </svg>
      </div>
    ),
    size,
  );
}
