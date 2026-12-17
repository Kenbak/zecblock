'use client';

import type { ReactNode } from 'react';
import { usePostQuantumVisible } from '@/hooks/usePostQuantumVisible';
import { PageSectionNav, type PageSection } from '@/components/PageSectionNav';
import { CURRENCY } from '@/lib/config';
import { PostQuantumSupplyChart } from './PostQuantumSupplyChart';
import { PostQuantumFlowsSection, BlockSpaceSection } from './QuantumStats';
import { PostQuantumTiles } from './PostQuantumNetwork';
import { BonsaiMoves } from './BonsaiMoves';
import { ExposedToBonsaiChart } from './ExposedToBonsaiChart';
import { BonsaiTxRate } from './BonsaiTxRate';
import { PostQuantumRateChart } from './PostQuantumRateChart';

/** A chapter opener: eyebrow, heading and one line that ties it to the previous chapter. */
export function ChapterHeader({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children: ReactNode }) {
  return (
    <div className="mb-6 max-w-3xl">
      <p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> {eyebrow}</p>
      <h2 id={`${id}-heading`} className="font-sans text-2xl font-semibold tracking-tight text-primary">{title}</h2>
      <p className="mt-2 type-prose text-secondary">{children}</p>
    </div>
  );
}

const SECTIONS_BEFORE: PageSection[] = [
  { id: 'today', label: 'Today' },
];
const SECTIONS_LIVE: PageSection[] = [
  { id: 'pq-adoption', label: 'Bonsai adoption' },
  { id: 'pq-cost', label: 'Network cost' },
];
const SECTIONS_AFTER: PageSection[] = [
  { id: 'upgrades', label: 'How it works' },
  { id: 'get-ready', label: 'What you can do' },
];

/** Jump links; the post-quantum chapters only appear once they are shown. */
export function QuantumSectionNav() {
  const live = usePostQuantumVisible();
  const sections = live ? [...SECTIONS_BEFORE, ...SECTIONS_LIVE, ...SECTIONS_AFTER] : [...SECTIONS_BEFORE, ...SECTIONS_AFTER];
  return <PageSectionNav sections={sections} ariaLabel="Quantum readiness sections" />;
}

/**
 * The two live post-quantum chapters: Bonsai adoption (how much, from where,
 * which transactions) and what it costs the network. Hidden as a whole on
 * mainnet until the first Bonsai coin exists (see usePostQuantumVisible).
 */
export function PostQuantumChapters() {
  if (!usePostQuantumVisible()) return null;
  return (
    <>
      <section id="pq-adoption" className="mb-12 scroll-mt-28" aria-labelledby="pq-adoption-heading">
        <ChapterHeader id="pq-adoption" eyebrow="BONSAI_ADOPTION" title="Bonsai adoption">
          How much {CURRENCY} has moved into post-quantum Bonsai coins, where it came from, and the latest transactions.
        </ChapterHeader>
        <div className="grid gap-6 lg:grid-cols-3 mb-6">
          <div className="lg:col-span-2 min-w-0"><PostQuantumSupplyChart /></div>
          <PostQuantumTiles id="pq-network" eyebrow="ADOPTION" title="Who has moved" tiles={['exposedMoved', 'addresses']} />
        </div>
        <div className="mb-6 grid gap-6 lg:grid-cols-2">
          <PostQuantumRateChart />
          <BonsaiTxRate />
        </div>
        <div className="mb-6"><ExposedToBonsaiChart /></div>
        <div className="mb-6"><PostQuantumFlowsSection /></div>
        <BonsaiMoves />
      </section>

      <section id="pq-cost" className="mb-12 scroll-mt-28" aria-labelledby="pq-cost-heading">
        <ChapterHeader id="pq-cost" eyebrow="NETWORK_COST" title="What Bonsai costs the network">
          Hash-based signatures are much larger than today&apos;s, and each Bonsai key can sign a limited number of times.
        </ChapterHeader>
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 min-w-0"><BlockSpaceSection /></div>
          <PostQuantumTiles id="pq-limits" eyebrow="COST_AND_LIMITS" title="Cost and limits" tiles={['cost', 'signingBudget']} />
        </div>
      </section>
    </>
  );
}
