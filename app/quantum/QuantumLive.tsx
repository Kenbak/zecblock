'use client';

import Link from 'next/link';
import { useMemo, type ReactNode } from 'react';
import { CURRENCY, isMainnet } from '@/lib/config';
import { isBonsaiTestnet } from '@/lib/network';
import { useApiQuery } from '@/hooks/useApiQuery';
import { BONSAI, BONSAI_REFRESH_MS, IRONWOOD_PQ, type BonsaiPhase, buildQuantumReadiness, formatCompactZec, formatShare, type QuantumReadiness } from '@/lib/quantum-readiness';
import { Lattice } from './Lattice';
import { useQuantumShare } from './QuantumShare';
import { bonsaiStatusLabel, useNu8Countdown } from './Nu8Countdown';

const ironwood = 'rgb(var(--color-ironwood-rgb))';
const gold = 'rgb(var(--color-gold-rgb))';
const green = 'rgb(var(--color-green-rgb))';
const pq = 'rgb(var(--color-pq-rgb))';

/** Server-rendered API payloads and when they were rendered (ms since epoch). */
export type QuantumInitial = { pools: unknown; exposed: unknown; renderedAt: number };

const REFRESH_MS = BONSAI_REFRESH_MS;

/**
 * Live readiness figures. The page is cached (ISR) and a quiet network can
 * serve a copy rendered hours ago, so the browser refetches on load when the
 * server data is older than {REFRESH_MS} and then every {REFRESH_MS}. All
 * sections share the same two requests (useApiQuery dedupes by URL).
 */
function useQuantumReadiness(initial: QuantumInitial): QuantumReadiness {
  const pools = useApiQuery<unknown>('/v1/shielded-pools/overview', undefined, {
    refreshInterval: REFRESH_MS, initialData: initial.pools ?? undefined, initialFetchedAt: initial.renderedAt,
  });
  const exposed = useApiQuery<unknown>('/v1/transparent/exposed/summary', undefined, {
    refreshInterval: REFRESH_MS, initialData: initial.exposed ?? undefined, initialFetchedAt: initial.renderedAt,
  });
  return useMemo(() => buildQuantumReadiness(pools.data ?? null, exposed.data ?? null), [pools.data, exposed.data]);
}

function formatUtc(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })} UTC`;
}

function Stage({ step, name, status, statusColor, title, value, caption, href }: {
  step: string; name: string; status: string; statusColor: 'green' | 'gold';
  title: string; value: string; caption: string; href: string;
}) {
  const dot = statusColor === 'green' ? green : gold;
  return (
    <Link href={href} className="block h-full rounded-xl focus-visible:outline-2">
      <div className="relative h-full rounded-xl border border-cipher-border bg-cipher-card p-5 transition-colors hover:border-cipher-border-alpha">
        <div className="flex items-center justify-between gap-3 mb-4">
          <span className="type-label text-muted uppercase">{step} · {name}</span>
          <span className="inline-flex items-center gap-1.5 type-label uppercase" style={{ color: dot }}>
            <span className="relative flex w-2 h-2">
              {statusColor === 'green' && <span className="absolute inset-0 rounded-full animate-ping opacity-60" style={{ background: dot }} />}
              <span className="relative w-2 h-2 rounded-full" style={{ background: dot }} />
            </span>
            {status}
          </span>
        </div>
        <p className="text-primary font-sans text-base font-medium leading-snug mb-5">{title}</p>
        <p className="type-metric tabular-nums text-primary">{value}</p>
        <p className="text-caption text-muted mt-1">{caption}</p>
      </div>
    </Link>
  );
}

function PoolTotal({ value, caption }: { value: string; caption: string }) {
  return (
    <div className="mb-5">
      <p className="type-metric tabular-nums text-primary">{value} <span className="text-muted text-base">{CURRENCY}</span></p>
      <p className="text-caption text-muted mt-1">{caption}</p>
    </div>
  );
}

function Panel({ eyebrow, title, anchor, children, footer }: { eyebrow: string; title: string; anchor: string; children: ReactNode; footer?: ReactNode }) {
  const share = useQuantumShare<HTMLElement>(title, anchor);
  return (
    <section ref={share.ref} id={anchor} className="card card-static flex flex-col scroll-mt-28">
      <div className="flex items-start justify-between gap-3"><p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> {eyebrow}</p>{share.control}</div>
      <h3 className="type-section text-primary font-sans mb-6">{title}</h3>
      <div className="flex-1">{children}</div>
      {footer && <div className="mt-6 pt-4 border-t border-cipher-border text-caption text-secondary">{footer}</div>}
      {share.attribution}
    </section>
  );
}

function Unavailable({ children }: { children: ReactNode }) {
  return <p className="font-sans text-muted" role="status">{children}</p>;
}

export function Fact({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-lg border border-cipher-border p-4">
      <p className="font-mono text-xl text-primary tabular-nums">{value}</p>
      <p className="text-caption text-muted mt-1">{label}</p>
    </div>
  );
}

/** A hash tree drawn as a bonsai: root at the base, branches of hashes, leaves as one-time keys. */
function HashTree() {
  const width = 360, base = 300, levels = 5, rise = 56;
  const nodes: Array<{ x: number; y: number; level: number; index: number }> = [];
  for (let level = 0; level < levels; level++) {
    const count = 2 ** level;
    const spread = 30 + level * 80;
    for (let index = 0; index < count; index++) {
      const x = width / 2 + (count === 1 ? 0 : (index / (count - 1) - 0.5) * spread);
      nodes.push({ x, y: base - level * rise - (level === levels - 1 ? (index % 2) * 10 : 0), level, index });
    }
  }
  const at = (level: number, index: number) => nodes.find(node => node.level === level && node.index === index)!;
  const edges = nodes.filter(node => node.level > 0).map(node => ({ child: node, parent: at(node.level - 1, Math.floor(node.index / 2)) }));
  return (
    <svg viewBox={`0 0 ${width} 330`} className="w-full h-auto" aria-hidden="true">
      <defs>
        <linearGradient id="q-branch" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor={gold} stopOpacity="0.9" />
          <stop offset="100%" stopColor={ironwood} stopOpacity="0.35" />
        </linearGradient>
        <radialGradient id="q-leaf">
          <stop offset="0%" stopColor={ironwood} stopOpacity="1" />
          <stop offset="100%" stopColor={ironwood} stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d={`M ${width / 2} ${base + 26} L ${width / 2} ${base}`} stroke={gold} strokeWidth="3" strokeLinecap="round" />
      <path d={`M ${width / 2 - 70} ${base + 28} Q ${width / 2} ${base + 22} ${width / 2 + 70} ${base + 28}`} stroke={gold} strokeOpacity="0.35" strokeWidth="1.5" fill="none" />
      {edges.map(({ child, parent }) => (
        <path key={`${child.level}-${child.index}`}
          d={`M ${parent.x} ${parent.y} C ${parent.x} ${parent.y - rise * 0.55}, ${child.x} ${child.y + rise * 0.45}, ${child.x} ${child.y}`}
          stroke="url(#q-branch)" strokeWidth={Math.max(3.2 - child.level * 0.6, 0.8)} fill="none" strokeLinecap="round" />
      ))}
      {nodes.filter(node => node.level < levels - 1).map(node => (
        <rect key={`n-${node.level}-${node.index}`} x={node.x - 3.5} y={node.y - 3.5} width="7" height="7" rx="1.5"
          fill="var(--color-bg)" stroke={gold} strokeOpacity="0.9" strokeWidth="1.2" />
      ))}
      {nodes.filter(node => node.level === levels - 1).map(node => (
        <g key={`l-${node.index}`}>
          <circle cx={node.x} cy={node.y} r="11" fill="url(#q-leaf)" opacity="0.35">
            <animate attributeName="opacity" values="0.15;0.5;0.15" dur={`${3 + (node.index % 4) * 0.7}s`} begin={`${(node.index * 0.37) % 3}s`} repeatCount="indefinite" />
          </circle>
          <circle cx={node.x} cy={node.y} r="3" fill={ironwood} />
        </g>
      ))}
    </svg>
  );
}

// How the intro sentence describes Bonsai in each phase.
const BONSAI_HERO_STATE: Record<BonsaiPhase, string> = {
  live: isMainnet ? 'live' : 'live on this testnet',
  scheduled: 'scheduled for NU8',
  testnet: 'live on testnet and coming to mainnet with NU8',
  'bonsai-testnet': 'live on this testnet',
};

export function QuantumHero({ initial, bonsaiPhase = isBonsaiTestnet() ? 'bonsai-testnet' : 'testnet' }: { initial: QuantumInitial; bonsaiPhase?: BonsaiPhase }) {
  const data = useQuantumReadiness(initial);
  const ironwoodKnown = data.pools.ironwood !== null;
  const hasBonsai = data.bonsaiZat !== null && data.bonsaiZat > BigInt(0);
  const countdown = useNu8Countdown();
  const bonsaiStatus = bonsaiStatusLabel(bonsaiPhase, countdown);
  return (
    <section className="relative overflow-hidden rounded-2xl border border-cipher-border bg-cipher-card px-5 py-6 sm:px-8 sm:py-8 mb-12">
      {/* Lattice backdrop: hash-based security, drawn as a quiet grid that fades out. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{ backgroundImage: 'linear-gradient(currentColor 1px, transparent 1px), linear-gradient(90deg, currentColor 1px, transparent 1px)', backgroundSize: '28px 28px', maskImage: 'radial-gradient(ellipse at 80% 0%, black 10%, transparent 70%)', WebkitMaskImage: 'radial-gradient(ellipse at 80% 0%, black 10%, transparent 70%)' }} />
      <div aria-hidden="true" className="pointer-events-none absolute -top-32 -right-24 w-[28rem] h-[28rem] rounded-full blur-3xl opacity-20"
        style={{ background: `radial-gradient(circle, ${gold}, transparent 65%)` }} />
      <div className="relative">
        <div className="grid lg:grid-cols-[1fr_220px] gap-6 items-end">
          <div>
            <p className="type-label uppercase mb-4" style={{ color: gold }}>Post-quantum roadmap</p>
            <p className="font-sans text-2xl sm:text-4xl font-semibold tracking-tight text-primary max-w-3xl leading-[1.1]">
              Zcash is going <span className="bg-clip-text text-transparent" style={{ backgroundImage: `linear-gradient(90deg, ${gold}, ${ironwood})` }}>post&#8209;quantum</span>.
            </p>
            <p className="type-prose text-secondary mt-4 max-w-xl">
              Ironwood notes are built to be recoverable after a quantum transition. Hash-based signatures for transparent ZEC are {BONSAI_HERO_STATE[bonsaiPhase]}, and Zcash Labs targets {IRONWOOD_PQ.soundTarget} for making Ironwood post-quantum sound without anyone moving coins.
            </p>
          </div>
          <div className="hidden lg:block -mb-4"><HashTree /></div>
        </div>
        <div className="relative mt-6 grid gap-4 md:grid-cols-3">
          <Stage step="01" name="Ironwood" status="Live" statusColor="green" href="/ironwood"
            title="Shielded notes built to be quantum-recoverable"
            value={formatCompactZec(data.pools.ironwood)}
            caption={ironwoodKnown ? `${CURRENCY} in Ironwood` : 'Balance temporarily unavailable'} />
          {/* Once Bonsai coins exist, the card shows how much is in them and leads to the adoption chapter. */}
          {hasBonsai ? (
            <Stage step="02" name="Bonsai" status={bonsaiStatus} statusColor={bonsaiPhase === 'scheduled' ? 'gold' : 'green'} href="#pq-adoption"
              title="Hash-based signatures for transparent ZEC"
              value={formatCompactZec(data.bonsaiZat)} caption={`${CURRENCY} in Bonsai coins`} />
          ) : (
            <Stage step="02" name="Bonsai" status={bonsaiStatus} statusColor={bonsaiPhase === 'scheduled' ? 'gold' : 'green'} href="#bonsai"
              title="Hash-based signatures for transparent ZEC"
              {...(bonsaiPhase === 'scheduled' && countdown
                ? { value: `${countdown.blocksToGo.toLocaleString('en-US')} blocks`, caption: `Until NU8 at block #${countdown.height.toLocaleString('en-US')}` }
                : { value: `${BONSAI.securityBits}-bit`, caption: 'SPHINCS-style, built on BLAKE2' })} />
          )}
          <Stage step="03" name="Ironwood PQ" status={`Target ${IRONWOOD_PQ.soundTarget}`} statusColor="gold" href="#ironwood-pq"
            title="Post-quantum soundness for Ironwood, in place"
            value="No move" caption="Holders would keep their coins where they are" />
        </div>
      </div>
    </section>
  );
}


export function QuantumPanels({ initial }: { initial: QuantumInitial }) {
  const data = useQuantumReadiness(initial);
  return (
    <div className="grid gap-6 lg:grid-cols-2 mb-8">
      <Panel eyebrow="TRANSPARENT_POOL" title="Public keys vs hidden keys" anchor="transparent-keys"
        footer={<>Spending from a transparent address publishes its public key, and some keys appear directly in output scripts. Other addresses keep their key behind a hash. Post-quantum signatures matter most for keys that are already on-chain.</>}>
        {data.exposed ? (
          <>
            <PoolTotal value={formatCompactZec(data.pools.transparent)} caption="in the transparent pool" />
            <Lattice color={gold} cellValue={formatCompactZec(data.pools.transparent === null ? null : data.pools.transparent / BigInt(200))}
              label={`${formatShare(data.exposedShare)} of transparent ZEC has a public key on-chain`}
              segments={[
                { label: 'Public key on-chain', value: formatCompactZec(data.exposed.zat), share: data.exposedShare, shareText: formatShare(data.exposedShare) },
                ...(data.bonsaiZat !== null && data.bonsaiZat > BigInt(0)
                  ? [{ label: 'Post-quantum', value: formatCompactZec(data.bonsaiZat), share: data.bonsaiShare, shareText: formatShare(data.bonsaiShare), color: pq }]
                  : []),
                { label: 'Key still hidden', value: data.hiddenTransparentZat === null ? '—' : `≈ ${formatCompactZec(data.hiddenTransparentZat)}`, share: data.hiddenShare, shareText: formatShare(data.hiddenShare), hollow: true },
              ]} />
          </>
        ) : <Unavailable>Transparent key data is temporarily unavailable.</Unavailable>}
      </Panel>

      <Panel eyebrow="SHIELDED_POOLS" title="Ironwood vs older pools" anchor="shielded-pools"
        footer={<>Since NU6.3, every Ironwood note is built for a future Recovery Protocol (ZIP 2005). The ZIP calls this a necessary step toward quantum security, not the finish line. <Link href="/ironwood" className="text-primary hover:underline">Track the migration →</Link></>}>
        {data.pools.ironwood !== null && data.ironwoodShare !== null && data.olderShieldedZat !== null ? (
          <>
            <PoolTotal value={formatCompactZec(data.pools.ironwood + data.olderShieldedZat)} caption="in the shielded pools" />
            <Lattice color={ironwood} cellValue={formatCompactZec((data.pools.ironwood + data.olderShieldedZat) / BigInt(200))}
              label={`${formatShare(data.ironwoodShare)} of shielded ZEC is in Ironwood`}
              segments={[
                { label: 'Ironwood, recoverable', value: formatCompactZec(data.pools.ironwood), share: data.ironwoodShare, shareText: formatShare(data.ironwoodShare) },
                { label: 'Older pools', value: formatCompactZec(data.olderShieldedZat), share: 1 - data.ironwoodShare, shareText: formatShare(1 - data.ironwoodShare), hollow: true },
              ]} />
          </>
        ) : <Unavailable>Pool balances are temporarily unavailable.</Unavailable>}
      </Panel>
    </div>
  );
}

export function BalancesNote({ initial, networkName }: { initial: QuantumInitial; networkName: string }) {
  const data = useQuantumReadiness(initial);
  const keyDataAsOf = formatUtc(data.exposed?.updatedAt);
  return (
    <p className="text-caption text-muted">
      Balances in {CURRENCY} from ZecBlock’s {networkName} index{keyDataAsOf ? `, key data as of ${keyDataAsOf}` : ''}. “Key still hidden” is the transparent pool minus the key-on-chain and post-quantum balances. Zcash is not quantum-secure yet; this page tracks the steps toward it.
    </p>
  );
}
