'use client';

import { useCallback, useRef, type RefObject } from 'react';
import { ChartShareControl } from '@/components/charts/ChartShareControl';
import { ChartWatermark } from '@/components/ChartWatermark';
import { BrandLogo } from '@/components/BrandLogo';
import { captureElementPng } from '@/lib/chart-export';
import { NETWORK } from '@/lib/api-config';

const publicBase = NETWORK === 'mainnet' ? 'https://zecblock.com' : NETWORK === 'testnet' ? 'https://testnet.zecblock.com' : 'https://crosslink.zecblock.com';
const networkName = NETWORK === 'mainnet' ? 'Zcash' : 'Zcash testnet';

/**
 * A ref for a quantum panel plus its share menu: PNG of the panel and a link
 * to its anchor on `path` (the /quantum page unless the panel lives elsewhere).
 */
export function useQuantumShare<T extends HTMLElement>(title: string, anchor: string, path = '/quantum') {
  const ref = useRef<T>(null);
  return { ref, control: <QuantumShare title={title} anchor={anchor} path={path} panelRef={ref} />, attribution: <QuantumAttribution /> };
}

function QuantumShare({ title, anchor, path, panelRef }: { title: string; anchor: string; path: string; panelRef: RefObject<HTMLElement | null> }) {
  const capture = useCallback(() => panelRef.current ? captureElementPng(panelRef.current) : Promise.reject(new Error('Chart unavailable')), [panelRef]);
  const shareUrl = `${publicBase}${path}#${anchor}`;
  return <div data-html2canvas-ignore="true" className="shrink-0">
    <ChartShareControl title={title} shareUrl={shareUrl} shareText={`${title} on ${networkName} · ${shareUrl}`} fileName={`zecblock-${anchor}.png`} capture={capture} />
  </div>;
}

/** Hidden on screen; shown only in the exported image. */
function QuantumAttribution() {
  return <div className="chart-export-attribution items-center gap-2 mt-4 text-caption font-mono text-muted"><BrandLogo compact /><ChartWatermark logo={false} className="!p-0" /></div>;
}
