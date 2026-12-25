import Link from 'next/link';
import { STATE_LABELS } from '@/lib/governance';
import type { GrantPart } from '@/lib/grant-parts';
import { formatUsd, formatUsdCompact } from '@/lib/grant-rounds';

/** Links the separate ballots of one grants round, so no part reads as the whole round. */
export function GrantRoundParts({ parts, now, currentId }: { parts: GrantPart[]; now: number; currentId?: string }) {
  if (parts.length === 0) return null;
  const isOpen = (part: GrantPart) => part.state === 'active' && part.endsAt > now;
  const total = parts.reduce((n, part) => n + part.proposals.length, 0);
  return <nav aria-labelledby="round-parts" className="mt-6">
    <h2 id="round-parts" className="text-sm font-semibold text-primary">{parts.length > 1 ? `This round has ${parts.length} separate ballots` : 'This round is split into separate ballots'}</h2>
    <p className="mt-1 text-sm text-secondary">{parts.length > 1 ? `Its ${total} proposals are split between them. ${parts.some(isOpen) ? 'Vote on each ballot separately.' : 'Each ballot has its own result.'}` : 'Only one of them could be read from the voting chain right now.'}</p>
    <ul className="mt-3 grid gap-3 sm:grid-cols-2">{parts.map(part => {
      const current = part.id === currentId;
      return <li key={part.id}><Link href={part.href} aria-current={current ? 'page' : undefined}
        className={`block h-full rounded-xl border p-4 transition-colors ${current ? 'border-brand-gold/40 bg-brand-gold/5' : 'border-cipher-border bg-cipher-card hover:border-brand-gold/40'}`}>
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className="text-sm font-semibold text-primary">{part.label} · {part.proposals.length} proposals</span>
          <span className={`text-xs ${current ? 'text-muted' : 'text-brand-gold'}`}>{current ? 'You are here' : 'View ballot →'}</span>
        </span>
        {part.categories.length > 0 && <span className="mt-1.5 block text-sm text-secondary">{part.categories.join(', ')}</span>}
        <span className="mt-1.5 block text-xs text-muted"><span className={isOpen(part) ? 'font-medium text-cipher-green' : undefined}>{part.state === 'active' && !isOpen(part) ? 'Voting closed' : STATE_LABELS[part.state]}</span>{part.requestedUsd !== null && ` · ${formatUsd(part.requestedUsd)} requested`}</span>
        {part.largest && <span className="mt-0.5 block text-xs text-muted">Largest: {part.largest.title} ({formatUsdCompact(part.largest.requestedUsd)})</span>}
      </Link></li>;
    })}</ul>
  </nav>;
}
