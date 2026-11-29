import Link from 'next/link';
import { formatSignedUSD, formatUSD, packCircles, type ExchangeEntity } from '@/lib/exchange-flows-view';

export interface BubbleDatum {
  entity: ExchangeEntity; href: string;
  inZec: number; outZec: number; inUsd: number | null; outUsd: number | null;
}

const GREEN = (a: number) => `rgb(var(--color-green-rgb) / ${a})`;
const ORANGE = (a: number) => `rgb(var(--color-orange-rgb) / ${a})`;
const zec = (v: number) => `${Math.round(v).toLocaleString('en-US')} ZEC`;
const short = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e5 ? 0 : 1)}K` : v.toFixed(0));

/**
 * One bubble per exchange: area is volume (deposited + withdrawn), colour is the
 * direction of the net flow (green: more withdrawn, orange: more deposited) and its strength the share of volume that was net.
 * Server-rendered SVG; colours follow the theme through CSS variables.
 */
export function ExchangeBubbles({ data }: { data: BubbleDatum[] }) {
  const bubbles = packCircles(data.map(d => ({ id: d.entity.id, value: d.inZec + d.outZec })), 118);
  if (!bubbles.length) return <p className="text-secondary">No movements in this window.</p>;
  const byId = new Map(data.map(d => [d.entity.id, d]));
  const pad = 8;
  const minX = Math.min(...bubbles.map(b => b.x - b.r)) - pad, maxX = Math.max(...bubbles.map(b => b.x + b.r)) + pad;
  const minY = Math.min(...bubbles.map(b => b.y - b.r)) - pad, maxY = Math.max(...bubbles.map(b => b.y + b.r)) + pad;
  return (
    <svg viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} className="w-full h-auto max-h-[520px]" role="img"
      aria-label="Exchanges sized by ZEC moved in this window and coloured by net direction">
      {bubbles.map(b => {
        const d = byId.get(b.id)!;
        const net = d.outZec - d.inZec, vol = d.inZec + d.outZec;
        const share = vol ? Math.abs(net) / vol : 0;
        const fill = net >= 0 ? GREEN(0.12 + 0.6 * share) : ORANGE(0.12 + 0.6 * share);
        const stroke = net >= 0 ? GREEN(0.9) : ORANGE(0.9);
        const bridge = d.entity.kind === 'bridge';
        // Every bubble carries its logo; the name joins it from 40, the net figure from 52.
        const withName = b.r >= 40, withNet = b.r >= 52;
        const logo = withName ? Math.min(28, b.r * 0.42) : Math.max(14, Math.min(26, b.r * 0.95));
        const nameSize = Math.min(15, b.r / 5), netSize = Math.min(12, b.r / 6.5);
        const blockH = logo + (withName ? 6 + nameSize : 0) + (withNet ? 3 + netSize : 0);
        const top = b.y - blockH / 2;
        const netUsd = d.inUsd != null && d.outUsd != null ? d.outUsd - d.inUsd : null;
        const title = `${d.entity.name}${bridge ? ' (bridge custody, not in exchange totals)' : ''}\nWithdrawn ${zec(d.outZec)}${d.outUsd != null ? ` · ${formatUSD(d.outUsd)}` : ''}\nDeposited ${zec(d.inZec)}${d.inUsd != null ? ` · ${formatUSD(d.inUsd)}` : ''}\nNet withdrawn ${net >= 0 ? '+' : '−'}${zec(Math.abs(net))}${netUsd != null ? ` · ${formatSignedUSD(netUsd)}` : ''}`;
        return (
          <Link key={b.id} href={d.href} prefetch={false} aria-label={title.replace(/\n/g, '; ')}>
            <g className="transition-opacity hover:opacity-80">
              <title>{title}</title>
              <circle cx={b.x} cy={b.y} r={b.r} fill={fill} stroke={stroke} strokeWidth={1.5} strokeDasharray={bridge ? '5 4' : undefined} />
              <image href={`/brands/entities/${d.entity.logo}`} x={b.x - logo / 2} y={top} width={logo} height={logo} preserveAspectRatio="xMidYMid meet" />
              {withName && (
                <text x={b.x} y={top + logo + 6 + nameSize * 0.85} textAnchor="middle" style={{ fill: 'var(--color-text-primary)', fontSize: nameSize, fontWeight: 600 }}>{d.entity.name}</text>
              )}
              {withNet && (
                <text x={b.x} y={top + logo + 6 + nameSize + 3 + netSize * 0.85} textAnchor="middle" style={{ fontSize: netSize, fill: stroke }} className="font-mono">
                  {net >= 0 ? '+' : '−'}{short(Math.abs(net))}
                </text>
              )}
            </g>
          </Link>
        );
      })}
    </svg>
  );
}
