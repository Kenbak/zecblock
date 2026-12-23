'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { Proposal } from '@/lib/governance';
import { GRANTS_REPO, GRANT_CATEGORIES, formatUsd, type GrantCategory, type GrantProposal } from '@/lib/grant-rounds';
import { grantBallotInfo, type GrantBallotInfo } from '@/lib/grant-ballot';
import { Chevron, SUMMARY_RESET, optionKind, pct } from './ResultBits';

/** The four answers of a grant ballot. Both rejections are a "no"; the lower-amount one is kept apart. */
type Bucket = 'accept' | 'reject' | 'lower' | 'abstain';
const BUCKETS: readonly Bucket[] = ['accept', 'reject', 'lower', 'abstain'];
const LABEL: Record<Bucket, string> = { accept: 'Accept', reject: 'Reject', lower: 'Lower amount', abstain: 'Abstain' };
const SHORT: Record<Bucket, string> = { accept: 'A', reject: 'R', lower: 'L', abstain: 'Ab' };
const FILL: Record<Bucket, string> = { accept: 'bg-cipher-green', reject: 'bg-danger', lower: 'bg-warning', abstain: 'bg-glass-18' };
const INK: Record<Bucket, string> = { accept: 'text-cipher-green', reject: 'text-danger', lower: 'text-warning', abstain: 'text-muted' };

/** Null when an option has no accept/reject/abstain meaning; the caller then falls back to plain rows. */
export function grantBuckets(p: Proposal): Record<Bucket, number> | null {
  const sum: Record<Bucket, number> = { accept: 0, reject: 0, lower: 0, abstain: 0 };
  for (const o of p.options) {
    const kind = optionKind(o.label);
    if (kind === 'other') return null;
    const bucket: Bucket = kind === 'support' ? 'accept' : kind === 'abstain' ? 'abstain' : /lower amount/i.test(o.label) ? 'lower' : 'reject';
    sum[bucket] += o.total_value;
  }
  return sum;
}

export type OtherPart = { label: string; href: string; proposals: { title: string; applicant: string | null; github: number | null }[] };
const normalize = (query: string) => query.trim().toLowerCase().replace(/^#/, '');
const matches = (q: string, title: string, applicant: string | null, github: number | null, id?: number) =>
  `${title} ${applicant ?? ''} ${github ?? ''} ${id ?? ''}`.toLowerCase().includes(q);

/** Search results that sit on the round's other ballots, linked so a search never looks like a gap. */
export function OtherPartMatches({ query, parts }: { query: string; parts: readonly OtherPart[] }) {
  const q = normalize(query);
  const found = q ? parts.map(part => ({ ...part, proposals: part.proposals.filter(p => matches(q, p.title, p.applicant, p.github)) })).filter(part => part.proposals.length > 0) : [];
  // Announce only the count: the full titles would be reread on every keystroke.
  return <>
    <p role="status" className="sr-only">{found.map(part => `${part.proposals.length} more in ${part.label}`).join(', ')}</p>
    {found.map(part => <p key={part.href} className="mt-3 text-sm text-secondary">
      In <Link href={part.href} className="text-brand-gold hover:underline">{part.label} <span aria-hidden="true">→</span></Link> {part.proposals.slice(0, 3).map(p => p.title).join(' · ')}{part.proposals.length > 3 && ` and ${part.proposals.length - 3} more`}
    </p>)}
  </>;
}

type Row = { p: Proposal; info: GrantBallotInfo; b: Record<Bucket, number>; total: number; lean: number | null };
type Sort = 'ballot' | 'lean' | 'count' | 'requested';
const SORTS: { id: Sort; label: string }[] = [
  { id: 'ballot', label: 'Ballot order' }, { id: 'lean', label: 'Strongest lean' }, { id: 'count', label: 'Most participation' }, { id: 'requested', label: 'Largest request' },
];

/**
 * The pass rule as one number: Accept minus both Reject options, in points of the
 * accept-or-reject total. Abstain is left out, as the rule leaves it out.
 */
function leanOf(b: Record<Bucket, number>): number | null {
  const decided = b.accept + b.reject + b.lower;
  return decided > 0 ? ((b.accept - b.reject - b.lower) / decided) * 100 : null;
}

function Lean({ lean }: { lean: number | null }) {
  if (lean === null) return <span className="font-mono text-sm text-muted">—</span>;
  const r = Math.round(lean);
  return <span className={`font-mono text-sm font-semibold tabular-nums ${r > 0 ? 'text-cipher-green' : r < 0 ? 'text-danger' : 'text-muted'}`}
    title="Accept minus both Reject options, in points of accept-or-reject">{r > 0 ? `+${r}` : r < 0 ? `−${-r}` : '±0'}</span>;
}

/** The site's thin stacked bar with a readout underneath; numbers never sit on colour. */
function Split({ b, total }: { b: Record<Bucket, number>; total: number }) {
  if (!(total > 0)) return <span className="block"><span className="block h-1.5 rounded-full bg-glass-4" /><span className="mt-1.5 block font-mono text-xs text-muted">No votes yet</span></span>;
  return <span className="block">
    <span className="flex h-1.5 gap-px overflow-hidden rounded-full bg-glass-4" role="img" aria-label={BUCKETS.map(k => `${LABEL[k]} ${pct(b[k], total)}`).join(', ')}>
      {BUCKETS.map(k => b[k] > 0 && <span key={k} className={FILL[k]} style={{ width: `${(b[k] / total) * 100}%` }} />)}
    </span>
    <span className="mt-1.5 flex flex-wrap gap-x-3 font-mono text-xs tabular-nums" aria-hidden="true">
      {BUCKETS.map(k => <span key={k} className={b[k] > 0 ? INK[k] : 'text-muted'}><span className="text-muted">{SHORT[k]}</span> {pct(b[k], total, 0)}</span>)}
    </span>
  </span>;
}

function Expanded({ r, amount }: { r: Row; amount: (n: number) => string }) {
  return <div className="border-t border-cipher-border-subtle bg-glass-2 px-4 py-4 md:pl-14">
    {(r.info.summary || r.p.description) && <p className="max-w-3xl whitespace-pre-line text-sm leading-relaxed text-secondary">{r.info.summary ?? r.p.description}</p>}
    <ul className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">{r.p.options.map(o => <li key={o.index} className="flex items-baseline justify-between gap-3">
      <span className="min-w-0 text-primary">{o.label}</span>
      <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{pct(o.total_value, r.total)} · {amount(o.total_value)}</span>
    </li>)}</ul>
    {r.info.github !== null && <a href={`${GRANTS_REPO}/issues/${r.info.github}`} target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-xs text-brand-gold hover:underline">Read the application ↗</a>}
  </div>;
}

export function GrantTally({ proposals, curated, otherParts = [], amount, formatCount, countLabel, live }: {
  proposals: Proposal[]; curated: readonly GrantProposal[]; otherParts?: readonly OtherPart[]; amount: (n: number) => string;
  /** The participation column: share counts while live, ZEC once published. */
  formatCount: (n: number) => string;
  /** Column header for the per-proposal participation count. */
  countLabel: string; live: boolean;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<GrantCategory | 'all'>('all');
  const [sort, setSort] = useState<Sort>('ballot');
  const rows = useMemo<Row[]>(() => proposals.map(p => {
    const b = grantBuckets(p)!;
    return { p, info: grantBallotInfo(p, curated), b, total: BUCKETS.reduce((n, k) => n + b[k], 0), lean: leanOf(b) };
  }), [proposals, curated]);
  const categories = useMemo(() => [...new Set(rows.map(r => r.info.category).filter((c): c is GrantCategory => c !== null))], [rows]);
  const visible = useMemo(() => {
    const q = normalize(query);
    return rows
      .filter(r => category === 'all' || r.info.category === category)
      .filter(r => !q || matches(q, r.info.title, r.info.applicant, r.info.github, r.p.id))
      .sort((a, b) => sort === 'count' ? b.total - a.total : sort === 'lean' ? (b.lean ?? -Infinity) - (a.lean ?? -Infinity) : sort === 'requested' ? (b.info.requestedUsd ?? 0) - (a.info.requestedUsd ?? 0) : a.p.id - b.p.id);
  }, [rows, query, category, sort]);
  const grid = 'md:grid-cols-[2.75rem_minmax(0,1.4fr)_minmax(0,1.6fr)_4rem_6.5rem_5rem]';

  return <div>
    {live && <details className="group mb-3 text-sm text-secondary">
      <summary className={`${SUMMARY_RESET} inline-flex flex-wrap items-center gap-x-1.5`}>One vote can produce several shares. ZEC weights and outcomes stay private until the final tally. <span className="inline-flex items-center gap-1 text-brand-gold">What is a share? <Chevron /></span></summary>
      <p className="mt-2 max-w-3xl rounded-lg border border-cipher-border-subtle bg-glass-2 px-3.5 py-2.5 text-xs leading-relaxed text-secondary">Each voting registration splits its weight into up to 16 encrypted shares per proposal, and each one is revealed for the option chosen, so there are many more shares than wallets. Share counts show activity, not ZEC: a small holder can produce as many shares as a large one, so the ZEC-weighted result published after the tally can differ sharply.</p>
    </details>}
    <div className="flex flex-col gap-2 sm:flex-row">
      <label className="flex-1"><span className="sr-only">Search proposals</span>
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search proposal, #issue or applicant"
          className="w-full rounded-lg border border-cipher-border bg-cipher-surface px-3 py-2 text-sm text-primary placeholder:text-muted focus:border-brand-gold/50 focus:outline-none" />
      </label>
      <label><span className="sr-only">Sort proposals</span>
        <select value={sort} onChange={e => setSort(e.target.value as Sort)} className="w-full rounded-lg border border-cipher-border bg-cipher-surface px-3 py-2 text-sm text-primary sm:w-auto">
          {SORTS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </label>
    </div>
    {categories.length > 1 && <div className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Filter by category">
      {(['all', ...categories] as const).map(c => <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)}
        className={`shrink-0 rounded-full border px-3 py-1 text-xs transition-colors ${category === c ? 'border-brand-gold/40 bg-brand-gold/10 text-brand-gold' : 'border-cipher-border text-secondary hover:text-primary'}`}>
        {c === 'all' ? 'All' : GRANT_CATEGORIES[c].short}
      </button>)}
    </div>}

    <OtherPartMatches query={query} parts={otherParts} />

    <div className="mt-3 overflow-hidden rounded-xl border border-cipher-border bg-cipher-card">
      <div className={`hidden items-center gap-4 border-b border-cipher-border px-4 py-2.5 font-mono text-caption uppercase tracking-wider text-muted md:grid ${grid}`}>
        <span>#</span><span>Proposal</span>
        <span className="flex flex-wrap gap-x-3">{BUCKETS.map(k => <span key={k} className="inline-flex items-center gap-1.5"><span className={`h-1.5 w-1.5 rounded-full ${FILL[k]}`} />{SHORT[k]} {LABEL[k]}</span>)}</span>
        <span className="text-right" title="Accept minus both Reject options, in points">Lean</span>
        <span className="text-right">Requested</span>
        <span className="text-right">{countLabel}</span>
      </div>
      {visible.length === 0 ? <p className="px-4 py-6 text-sm text-muted">No proposals on this ballot match your search.</p>
        : <div className="divide-y divide-cipher-border-subtle">{visible.map(r => <details key={r.p.id} className="group">
          <summary className={`${SUMMARY_RESET} grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 px-4 py-3 hover:bg-glass-2 md:items-center ${grid}`}>
            <span className="pt-0.5 font-mono text-xs text-muted md:pt-0">{r.info.github ?? r.p.id}</span>
            <span className="min-w-0">
              <span className="block text-sm font-medium leading-snug text-primary">{r.info.title} <Chevron /></span>
              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                {r.info.applicant && <span>{r.info.applicant}</span>}
                {r.info.ownApplication && <span className="rounded border border-brand-gold/30 px-1.5 py-px font-mono text-caption text-brand-gold">ZecBlock’s application</span>}
              </span>
            </span>
            <span className="text-right md:order-4"><Lean lean={r.lean} /></span>
            <span className="col-span-2 col-start-2 md:order-3 md:col-span-1 md:col-start-auto"><Split b={r.b} total={r.total} /></span>
            <span className="col-start-2 flex justify-between gap-4 font-mono text-xs tabular-nums text-muted md:contents">
              <span className="md:order-5 md:text-right md:text-sm md:text-primary">{r.info.requestedUsd !== null ? formatUsd(r.info.requestedUsd) : '—'}</span>
              <span className="md:order-6 md:text-right md:text-sm md:text-primary">{formatCount(r.total)}<span className="md:hidden"> {countLabel.toLowerCase()}</span></span>
            </span>
          </summary>
          <Expanded r={r} amount={amount} />
        </details>)}</div>}
    </div>
    <p className="mt-2 text-xs leading-relaxed text-muted">
      Lean is Accept minus both Reject options, in points of everything but Abstain: above zero, Accept is ahead under the pass rule. {live ? 'Live figures are shares, not ZEC; the ZEC-weighted result published after the tally can differ.' : 'Percentages are of ZEC participating on each proposal; the 420,000 ZEC minimum also applies.'}
    </p>
  </div>;
}
