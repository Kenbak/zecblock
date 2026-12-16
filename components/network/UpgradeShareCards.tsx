'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChartShareControl } from '@/components/charts/ChartShareControl';
import { NETWORK } from '@/lib/api-config';
import { NU7_CARD_LABELS, type Nu7CardId } from '@/lib/nu7-cards';
import { NU8_CARD_LABELS, type Nu8CardId } from '@/lib/nu8-cards';

const SITE = NETWORK === 'testnet' ? 'https://testnet.zecblock.com' : 'https://zecblock.com';

type Upgrade = 'nu7' | 'nu8';
type CardId<U extends Upgrade> = U extends 'nu7' ? Nu7CardId : Nu8CardId;

const UPGRADES = {
  nu7: {
    name: 'NU7', labels: NU7_CARD_LABELS as Record<string, string>, src: (id: string) => `/network/upgrades/card/${id}`,
    page: { countdown: '/network/upgrades#nu7', blocks: '/network/block-speed', nsm: '/network#nu7-accounting', readiness: '/network/nodes' } as Record<string, string>,
  },
  nu8: {
    name: 'NU8', labels: NU8_CARD_LABELS as Record<string, string>, src: (id: string) => `/network/upgrades/card/nu8-${id}`,
    page: { countdown: '/network/upgrades#nu8', readiness: '/network/nodes', supply: '/quantum#pq-adoption', transactions: '/quantum' } as Record<string, string>,
  },
} as const;

function CardShare({ upgrade, id }: { upgrade: Upgrade; id: string }) {
  const { name, labels, src: srcFor, page } = UPGRADES[upgrade];
  const [failed, setFailed] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  // A server-rendered image can fail (503) before hydration attaches onError.
  useEffect(() => {
    const el = img.current;
    if (el?.complete && el.naturalWidth === 0) setFailed(true);
  }, []);
  const src = srcFor(id);
  const capture = useCallback(async () => {
    const response = await fetch(src);
    if (!response.ok) throw new Error(`${name} card unavailable`);
    return response.blob();
  }, [src, name]);
  // Cards without authoritative data (503) are omitted rather than shown empty.
  if (failed) return null;
  return <figure className="w-[82%] shrink-0 snap-start min-w-0 rounded-lg border border-cipher-border bg-glass-3 p-2 sm:w-auto">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img ref={img} src={src} alt={`${name} ${labels[id].toLowerCase()} card`} width={1200} height={675} loading="lazy"
      className="aspect-video w-full rounded-md" onError={() => setFailed(true)} />
    <figcaption className="flex items-center justify-between gap-2 pt-2 pl-1">
      <span className="text-caption font-mono text-secondary">{labels[id]}</span>
      <ChartShareControl title={labels[id].startsWith(name) ? labels[id] : `${name} ${labels[id].toLowerCase()}`} shareUrl={`${SITE}${page[id]}`}
        shareText={`${name} on Zcash: ${labels[id].replace(`${name} `, '').toLowerCase()}`} fileName={`zecblock-${upgrade}-${id}.png`} capture={capture} />
    </figcaption>
  </figure>;
}

/** Ready-made images for posting upgrade facts; each links back to its live page. */
export function UpgradeShareCards<U extends Upgrade>({ upgrade, cards }: { upgrade: U; cards: readonly CardId<U>[] }) {
  const { name } = UPGRADES[upgrade];
  const heading = `${upgrade}-share-heading`;
  return <section aria-labelledby={heading} className="mt-5">
    <h3 id={heading} className="text-sm font-semibold text-primary mb-1">Share {name}</h3>
    <p className="text-caption text-muted mb-3">Live images, ready to post. Each links back to its data. <Link href="/cards" className="text-primary hover:underline">More Zcash data cards</Link></p>
    {/* Phones swipe through the cards; wider screens see them side by side. */}
    <div className={`-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 no-scrollbar sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 ${cards.length === 3 ? 'xl:grid-cols-3' : cards.length === 2 ? '' : 'xl:grid-cols-4'}`}>
      {cards.map(id => <CardShare key={id} upgrade={upgrade} id={id} />)}
    </div>
  </section>;
}
