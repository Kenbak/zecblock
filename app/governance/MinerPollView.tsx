import Link from 'next/link';
import type { ReactNode } from 'react';
import type { MinerTally } from '@/lib/miner-poll-data';
import { minerPollBlocks, type MinerPoll, type MinerPollAnswer, type MinerPollOption } from '@/lib/miner-poll';
import { BallotChips } from '@/components/MinerPollBallot';
import { PoolLogo } from '@/components/PoolLogo';
import { GovernanceShell } from './GovernanceUI';
import { ResultsHeading, StatusBadge, VoteHeader } from './VoteHeader';

type Tally = MinerTally;

const fmt = (n: number) => n.toLocaleString('en-US');
const pct = (n: number, d: number, digits = 2) => (d > 0 ? `${((n / d) * 100).toFixed(digits)}%` : '—');
const answers = (ballot: string) => ballot.split('') as MinerPollAnswer[];

const STATE_LABEL: Record<Tally['state'], string> = {
  upcoming: 'Opens soon',
  open: 'Voting open',
  confirming: 'Awaiting confirmations',
  final: 'Final',
};
const STATE_TONE = { upcoming: 'upcoming', open: 'open', confirming: 'counting', final: 'closed' } as const;

const TONE: Record<MinerPollOption['tone'], { bar: string; text: string }> = {
  support: { bar: 'bg-cipher-green', text: 'text-cipher-green' },
  partial: { bar: 'bg-cipher-green/45', text: 'text-cipher-green' },
  oppose: { bar: 'bg-danger', text: 'text-danger' },
  abstain: { bar: 'bg-glass-18', text: 'text-secondary' },
};

const segmentsOf = (poll: MinerPoll) => [
  ...poll.options.map((o, i) => ({ key: String(i + 1), label: o.label, ...TONE[o.tone] })),
  { key: 'none', label: 'No ballot', bar: 'bg-glass-6', text: 'text-muted' },
];

function PollLegend({ poll }: { poll: MinerPoll }) {
  return <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
    {segmentsOf(poll).map(s => <li key={s.key} className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${s.bar}`} />{s.label}</li>)}
  </ul>;
}

function QuestionResult({ poll, tally, index }: { poll: MinerPoll; tally: Tally; index: number }) {
  const SEGMENTS = segmentsOf(poll);
  const q = poll.questions[index];
  const counts = tally.questions[index].options.map(o => o.count);
  const answered = counts.reduce((s, c) => s + c, 0);
  const values = [...counts, Math.max(tally.observedBlocks - answered, 0)];
  const notMined = Math.max(tally.totalBlocks - tally.observedBlocks, 0);
  const lead = counts.indexOf(Math.max(...counts));
  const tied = counts.filter(v => v === values[lead]).length > 1;
  return (
    <div className="px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="min-w-0 text-sm text-primary">{poll.questions.length > 1 && <span className="mr-3 font-mono text-xs text-muted">Q{index + 1}</span>}<span className="font-medium">{q.text}</span></h3>
        {answered > 0 && <span className="text-xs">{tied ? <span className="text-muted">Tied</span> : <><span className={SEGMENTS[lead].text}>{SEGMENTS[lead].label}</span> <span className="font-mono font-semibold tabular-nums text-primary">{pct(values[lead], tally.observedBlocks, 1)}</span></>}</span>}
      </div>
      <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-glass-4" role="img"
        aria-label={`${SEGMENTS.map((s, i) => `${s.label} ${fmt(values[i])} blocks`).join(', ')}${notMined ? `, ${fmt(notMined)} blocks not yet mined` : ''}`}>
        {values.map((v, i) => v > 0 && <div key={SEGMENTS[i].key} className={SEGMENTS[i].bar} style={{ width: `${(v / Math.max(tally.observedBlocks, 1)) * 100}%` }} />)}
      </div>
      <ul className="mt-2.5 space-y-1.5">
        {SEGMENTS.map((s, i) => <li key={s.key} className="flex items-baseline justify-between gap-x-3 text-sm">
          <span className="min-w-0"><span className={`mr-2 inline-block h-2 w-2 rounded-full align-middle ${s.bar}`} aria-hidden="true" /><span className="text-primary">{s.label}</span></span>
          <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{pct(values[i], tally.observedBlocks)} · {fmt(values[i])} blocks</span>
        </li>)}
      </ul>
    </div>
  );
}

/** One miner poll: status, results, pools and method. `context` holds what only this poll needs to say. */
export function MinerPollView({ poll, tally, description, action, context, runBy }: {
  poll: MinerPoll; tally: Tally | null; description: string; action: ReactNode; context?: ReactNode; runBy: ReactNode;
}) {
  const links = poll.links;
  const single = poll.questions.length === 1;

  return (
    <GovernanceShell title={poll.title} description={description} path={poll.path}>
      <div className="space-y-6">
        <VoteHeader
          status={<StatusBadge label={tally ? STATE_LABEL[tally.state] : 'Tally unavailable'} tone={tally ? STATE_TONE[tally.state] : 'problem'} />}
          when={<>Blocks <span className="font-mono text-primary">{fmt(poll.startHeight)}–{fmt(poll.endHeight)}</span></>}
          action={action}
          notice={!tally ? <>The count could not be loaded. This does not mean no ballots were cast. Check the <a className="underline" href={links.officialTally}>official tally ↗</a>.</>
            : tally.observedBlocks < tally.expectedObservedBlocks ? `${fmt(tally.expectedObservedBlocks - tally.observedBlocks)} blocks in the window are not indexed yet, so this count is incomplete.` : null}
          metrics={tally ? [
            { label: 'Ballots', value: fmt(tally.blocksWithBallot), note: `of ${fmt(tally.observedBlocks)} blocks mined` },
            { label: 'Participation', value: pct(tally.blocksWithBallot, tally.totalBlocks, 1), note: `of all ${fmt(tally.totalBlocks)} blocks` },
            { label: single ? 'Choices' : 'Questions', value: single ? poll.options.length : poll.questions.length, note: 'One ballot per block' },
            { label: 'Chain tip', value: <Link href={`/block/${tally.tipHeight}`} prefetch={false} className="hover:text-brand-gold">{fmt(tally.tipHeight)}</Link>,
              note: tally.state === 'upcoming' ? `${fmt(poll.startHeight - tally.tipHeight)} blocks to go` : tally.state === 'final' ? 'Final: 100 confirmations' : tally.state === 'confirming' ? 'Final at 100 confirmations' : `${fmt(poll.endHeight - tally.tipHeight)} blocks left` },
          ] : []} />

        {context}

        {tally && (
          <section aria-labelledby="questions-heading">
            <ResultsHeading id="questions-heading" aside={tally.observedBlocks > 0 ? <PollLegend poll={poll} /> : undefined}>{tally.observedBlocks > 0 ? 'Results' : single ? 'Question' : 'Questions'}{single ? '' : ` · ${poll.questions.length}`}</ResultsHeading>
            {tally.observedBlocks > 0
              ? <div className="divide-y divide-cipher-border-subtle overflow-hidden rounded-xl border border-cipher-border bg-cipher-card">{poll.questions.map((_, i) => <QuestionResult key={i} poll={poll} tally={tally} index={i} />)}</div>
              : <ol className="space-y-2 rounded-xl border border-cipher-border bg-cipher-card p-4 text-sm text-secondary sm:p-5">
                  {poll.questions.map((q, i) => <li key={i}>{!single && <span className="mr-2 font-mono text-xs text-muted">Q{i + 1}</span>}{q.text}</li>)}
                  {single && poll.options.map((o, i) => <li key={o.short}><span className="mr-2 font-mono text-xs text-muted">{i + 1}</span>{o.text}</li>)}
                  <li className="pt-2 text-xs text-muted">Results appear here once block {fmt(poll.startHeight)} is mined.</li>
                </ol>}
            {tally.observedBlocks > 0 && <p className="mt-3 text-xs text-muted">Shares of the {fmt(tally.observedBlocks)} blocks mined{tally.observedBlocks < tally.totalBlocks ? ` so far · ${fmt(tally.totalBlocks - tally.observedBlocks)} still to come` : ' in the window'}. Each block is one vote, not hashrate or ZEC.</p>}
          </section>
        )}

        {tally && tally.pools.length > 0 && (
          <section aria-labelledby="pools-heading">
            <ResultsHeading id="pools-heading" aside={<span className="text-xs text-muted">Every block counts with its own ballot</span>}>By mining pool · {tally.pools.length}</ResultsHeading>
            <div className="overflow-x-auto rounded-xl border border-cipher-border bg-cipher-card px-4 py-1">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-cipher-border text-left text-xs text-muted">
                  <th className="py-2 pr-4 font-normal">Pool</th>
                  <th className="py-2 pr-4 text-right font-normal">Blocks</th>
                  <th className="hidden py-2 pr-4 text-right font-normal sm:table-cell">With ballot</th>
                  <th className="py-2 font-normal">Latest ballot{single ? '' : ` (Q1–Q${poll.questions.length})`}</th>
                </tr></thead>
                <tbody>
                  {tally.pools.map(p => (
                    <tr key={p.pool ?? 'unattributed'} className="border-b border-cipher-border-subtle last:border-0">
                      <td className="py-2.5 pr-4"><span className={`inline-flex items-center gap-2 whitespace-nowrap ${p.pool ? 'text-primary' : 'text-muted'}`}>{p.pool && <PoolLogo name={p.pool} />}{p.pool ?? 'Unattributed'}</span></td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-secondary">{fmt(p.blocks)}</td>
                      <td className="hidden py-2.5 pr-4 text-right font-mono tabular-nums text-secondary sm:table-cell">{fmt(p.ballots)}</td>
                      <td className="py-2.5">{p.latest
                        ? <span className="inline-flex items-center gap-2"><BallotChips answers={answers(p.latest.ballot)} poll={poll} /><Link href={`/block/${p.latest.height}`} prefetch={false} className="font-mono text-xs text-muted hover:text-primary">#{fmt(p.latest.height)}</Link></span>
                        : <span className="text-xs text-muted">No ballot</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tally && tally.recentBallots.length > 0 && (
          <section aria-labelledby="recent-heading">
            <ResultsHeading id="recent-heading" aside={<Link href="/blocks" className="text-xs text-brand-gold hover:underline">All blocks →</Link>}>Latest ballots · {Math.min(tally.recentBallots.length, 12)}</ResultsHeading>
            <ul className="divide-y divide-cipher-border-subtle rounded-xl border border-cipher-border bg-cipher-card px-4 py-1">
              {tally.recentBallots.slice(0, 12).map(b => (
                <li key={b.height} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="inline-flex items-center gap-2 text-sm">
                    <Link href={`/block/${b.height}`} prefetch={false} className="font-mono text-primary hover:text-brand-gold">#{fmt(b.height)}</Link>
                    <span className={`inline-flex items-center gap-1.5 ${b.pool ? 'text-secondary' : 'text-muted'}`}>{b.pool && <PoolLogo name={b.pool} />}{b.pool ?? 'Unattributed'}</span>
                  </span>
                  <BallotChips answers={answers(b.ballot)} poll={poll} />
                </li>
              ))}
            </ul>
          </section>
        )}

        <details className="group rounded-xl border border-cipher-border">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden sm:px-5">
            <span className="text-sm font-semibold text-primary">How this count works <span className="ml-1 inline-block text-muted transition-transform group-open:rotate-90" aria-hidden="true">›</span></span>
            <span className="text-xs text-muted">Run by the Zcash Foundation</span>
          </summary>
          <div className="border-t border-cipher-border-subtle px-4 pb-4 sm:px-5">
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-secondary">
            <li>{runBy} Miners vote by putting a ballot in the coinbase of each block they mine.</li>
            {tally && tally.memoUncheckedBlocks > 0 && <li>{fmt(tally.memoUncheckedBlocks)} blocks pay the coinbase to a shielded address and carry no ballot in the script. A ballot in their coinbase memo would count in the official tally; ZecBlock does not read memo ballots yet.</li>}
            <li>A ballot is the text <code className="text-primary">zpoll:{poll.electionId}:</code> followed by {single ? 'one character' : 'one character per question'}: {poll.options.map((o, i) => <span key={o.short}>{i > 0 && ', '}<code>{i + 1}</code> {o.label}</span>)}{!single && <>, <code>-</code> no answer</>}, ending with <code>/</code>.</li>
            <li>ZecBlock reads the coinbase script data of every canonical block in the window and counts the first valid ballot, following the <a className="text-brand-gold hover:underline" href={links.zip}>draft ZIP</a>.</li>
            <li>The ZIP measures results against all {fmt(minerPollBlocks(poll))} blocks in the window. While voting is open, shares are of the blocks mined so far. A block without a ballot answers no question.</li>
            <li>The result is final once the end block has 100 confirmations. Until then a reorg can change the count.</li>
            <li>This is an independent count. Compare it with the <a className="text-brand-gold hover:underline" href={links.officialTally}>official tally ↗</a>.</li>
          </ul>
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-secondary">
            <a className="underline underline-offset-4 hover:text-primary" href={links.announcement}>Announcement ↗</a>
            <a className="underline underline-offset-4 hover:text-primary" href={links.definition}>Poll definition ↗</a>
            <a className="underline underline-offset-4 hover:text-primary" href={links.builder}>Ballot builder for miners ↗</a>
            <Link className="underline underline-offset-4 hover:text-primary" href="/mining">Mining pools →</Link>
          </div>
          </div>
        </details>
      </div>
    </GovernanceShell>
  );
}
