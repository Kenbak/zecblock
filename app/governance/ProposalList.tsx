'use client';

import { useState } from 'react';
import type { Proposal } from '@/lib/governance';
import type { GrantProposal } from '@/lib/grant-rounds';
import { Chevron, KIND_TEXT, StackedBar, SUMMARY_RESET, optionKind, pct, sliceTones } from './ResultBits';
import { GrantTally, OtherPartMatches, grantBuckets, type OtherPart } from './GrantTally';

type Props = { proposals: Proposal[]; published: boolean; zecPerUnit: number | null; variant?: 'poll' | 'grants'; /** Values are live revealed-share counts, not ZEC. */ live?: boolean;
  /** Reviewed proposals of the round, joined to ballot items by FPF issue number. */ curated?: readonly GrantProposal[];
  /** The round's other ballots, so a search here can point to them. */ otherParts?: readonly OtherPart[] };

const totalOf = (p: Proposal) => p.options.reduce((n, o) => n + o.total_value, 0);
const slices = (p: Proposal) => p.options.map(o => ({ key: o.index, label: o.label, value: o.total_value }));

/** Answers always in view, so open and finished polls share one layout; only long explanations fold away. */
function OptionLines({ p, published, amount }: { p: Proposal; published: boolean; amount: (n: number) => string }) {
  const total = totalOf(p);
  const tones = sliceTones(slices(p));
  return <ul className={published ? 'mt-2.5 space-y-1.5' : 'mt-2.5 flex flex-wrap gap-x-6 gap-y-1.5'}>{p.options.map((o, i) => <li key={o.index} className="flex items-baseline justify-between gap-x-3 text-sm">
    <span className="min-w-0"><span className={`mr-2 inline-block h-2 w-2 rounded-full align-middle ${published ? tones[i] : 'bg-glass-12'}`} aria-hidden="true" /><span className="text-primary">{o.label}</span></span>
    {published && <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{pct(o.total_value, total, 2)} · {amount(o.total_value)}</span>}
  </li>)}</ul>;
}

function QuestionDetails({ p }: { p: Proposal }) {
  const described = p.options.filter(o => o.description);
  if (!p.description && described.length === 0) return null;
  return <details className="group mt-2.5">
    <summary className={`${SUMMARY_RESET} inline-flex items-center gap-1.5 text-xs text-muted hover:text-secondary`}>About this question <Chevron /></summary>
    {p.description && <p className="mt-2 max-w-4xl whitespace-pre-line text-sm leading-relaxed text-secondary">{p.description}</p>}
    {described.length > 0 && <dl className="mt-2 space-y-1.5 text-xs leading-relaxed">{described.map(o => <div key={o.index}><dt className="inline text-primary">{o.label}</dt> <dd className="inline text-secondary">{o.description}</dd></div>)}</dl>}
  </details>;
}

function PollRows({ proposals, published, amount }: { proposals: Proposal[]; published: boolean; amount: (n: number) => string }) {
  return <div className="divide-y divide-cipher-border-subtle overflow-hidden rounded-xl border border-cipher-border bg-cipher-card">{proposals.map(p => {
    const total = totalOf(p);
    const lead = [...p.options].sort((a, b) => b.total_value - a.total_value)[0];
    const tied = p.options.filter(o => o.total_value === lead.total_value).length > 1;
    return <div key={p.id} className="px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="min-w-0 text-sm text-primary"><span className="mr-3 font-mono text-xs text-muted">Q{p.id}</span><span className="font-medium">{p.title}</span></h3>
        {published && total > 0 && <span className="text-xs">{tied ? <span className="text-muted">Tied</span> : <><span className={KIND_TEXT[optionKind(lead.label)]}>{lead.label.replace(/\.$/, '')}</span> <span className="font-mono font-semibold tabular-nums text-primary">{pct(lead.total_value, total)}</span></>}</span>}
      </div>
      {published && total > 0 && <div className="mt-2 flex items-center gap-3"><div className="flex-1"><StackedBar slices={slices(p)} total={total} tall /></div><span className="shrink-0 font-mono text-caption text-muted">{amount(total)}</span></div>}
      <OptionLines p={p} published={published} amount={amount} />
      <QuestionDetails p={p} />
    </div>;
  })}</div>;
}

export function ProposalList({ proposals, published, zecPerUnit, variant = 'poll', live = false, curated = [], otherParts = [] }: Props) {
  const [query, setQuery] = useState('');
  const visible = proposals.filter(p => `${p.title} ${p.description}`.toLowerCase().includes(query.trim().toLowerCase().replace(/^#/, '')));
  // Live counts are revealed vote shares, never ZEC: label them as such everywhere.
  const amount = live ? (n: number) => `${n.toLocaleString('en-US')} shares`
    : (units: number) => `${(units * (zecPerUnit ?? 1)).toLocaleString('en-US', { maximumFractionDigits: 0 })} ${zecPerUnit === null ? 'units' : 'ZEC'}`;
  const counted = published || live;
  // The funding table needs every option to read as accept, reject or abstain.
  const grants = variant === 'grants' && counted && proposals.every(p => grantBuckets(p));
  return <section className="mt-6" aria-label={published ? 'Results by proposal' : live ? 'Live vote shares by proposal' : 'Ballot proposals'}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="font-mono text-xs uppercase tracking-wider text-muted">{published ? 'Results' : live ? <><span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-cipher-green align-middle" aria-hidden="true" />Live tally</> : 'Proposals'} · {proposals.length}</h2>
      {!counted && <p className="text-xs text-muted">ZEC-weighted results appear here once the tally is published.</p>}
      {live && <p className="text-xs text-muted">{grants ? 'Revealed shares · checks every minute' : 'Revealed vote shares · updates every minute'}</p>}
      {!grants && proposals.length > 8 && <label className="w-full sm:w-56"><span className="sr-only">Search proposals</span><input type="search" placeholder="Search proposals" value={query} onChange={e => setQuery(e.target.value)} className="w-full rounded-md border border-cipher-border bg-cipher-surface px-3 py-1.5 text-sm text-primary placeholder:text-muted" /></label>}
    </div>
    {grants ? <GrantTally proposals={proposals} curated={curated} otherParts={otherParts} amount={amount} formatCount={live ? n => n.toLocaleString('en-US') : n => (n * (zecPerUnit ?? 1)).toLocaleString('en-US', { maximumFractionDigits: 0 })} countLabel={live ? 'Shares' : zecPerUnit === null ? 'Units' : 'ZEC'} live={live} />
      : <><OtherPartMatches query={query} parts={otherParts} />{visible.length === 0 ? <p className="py-5 text-sm text-muted">No proposals on this ballot match your search.</p>
      : <PollRows proposals={visible} published={counted} amount={amount} />}</>}
    {live && !grants && <p className="mt-3 text-xs text-muted">Shares are not ZEC; the ZEC-weighted result is published after the tally and can differ.</p>}
    {published && !grants && <p className="mt-3 text-xs leading-relaxed text-muted">{grants ? 'No combines every rejection option. ' : ''}Shares include abstentions. Participation is per {grants ? 'proposal' : 'question'}, so totals cannot be added into unique ZEC.{grants ? ' The largest option alone does not establish grant approval.' : ''}</p>}
  </section>;
}
