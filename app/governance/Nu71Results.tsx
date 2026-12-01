import Link from 'next/link';
import { ANSWERS, NU7_1_PANELS, NU7_1_QUESTIONS, NU7_1_RESULTS_TOPIC, answerCounts, leadingAnswer, type Answer, type Counts } from '@/lib/nu7-1-poll';
import type { MinerTally } from '@/lib/miner-poll-data';
import type { Vote } from '@/lib/governance';
import { MINER_POLL } from '@/lib/miner-poll';
import { MINER_POLL_PATH } from '@/components/MinerPollBallot';
import { Chevron, KIND_LABEL as LABEL, KIND_TEXT as TEXT, Legend, StackedBar, SUMMARY_RESET, pct } from './ResultBits';

type Group = {
  key: string;
  name: string;
  unit: string;
  method: string;
  source: { label: string; href: string; internal?: boolean };
  /** Per question; null when this group's data is unavailable. */
  counts: (Counts | null)[];
  /** Miners only: blocks in the window without an answer to the question. */
  noAnswer?: number[];
  format: (n: number) => string;
};

const TINT: Record<Answer, string> = { support: 'var(--color-cipher-green)', oppose: 'var(--color-danger)', abstain: 'var(--glass-18)' };

const int = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 });

function buildGroups(vote: Vote, miners: MinerTally | null): Group[] {
  const unit = vote.zecPerUnit ?? 1;
  const coin: Group = {
    key: 'coinholders', name: 'Coinholders', unit: vote.zecPerUnit ? 'ZEC' : 'weight', method: 'Shielded vote · voting chain',
    source: { label: 'Voting-chain tally', href: `#verify` , internal: true },
    counts: NU7_1_QUESTIONS.map((_, i) => {
      const p = vote.state === 'results' ? vote.proposals.find(x => x.id === i + 1) : undefined;
      const c = p ? answerCounts(p.options) : null;
      return c ? [c[0] * unit, c[1] * unit, c[2] * unit] as const : null;
    }),
    format: int,
  };
  const panels: Group[] = NU7_1_PANELS.map(p => ({
    key: p.key, name: p.name, unit: 'ballots', method: p.method, source: p.source, counts: [...p.counts], format: int,
  }));
  const answered = (i: number) => miners?.questions[i]?.options ?? [];
  const minerCount = (i: number, option: number) => answered(i).find(o => o.option === option)?.count ?? 0;
  const miner: Group = {
    key: 'miners', name: 'Miners', unit: 'blocks', method: 'Coinbase ballots · ZecBlock count',
    source: { label: 'Miner poll tally', href: MINER_POLL_PATH, internal: true },
    counts: NU7_1_QUESTIONS.map((_, i) => miners && miners.questions[i] ? [minerCount(i, 1), minerCount(i, 2), minerCount(i, 3)] as const : null),
    noAnswer: NU7_1_QUESTIONS.map((_, i) => miners ? Math.max(miners.totalBlocks - [1, 2, 3].reduce((s, o) => s + minerCount(i, o), 0), 0) : 0),
    format: int,
  };
  return [coin, ...panels, miner];
}

/** Denominator: answers cast, or for miners every block in the window (the ZIP's basis). */
const base = (g: Group, i: number) => (g.counts[i] ?? [0, 0, 0]).reduce((s, c) => s + c, 0) + (g.noAnswer?.[i] ?? 0);

function MiniBar({ counts, rest, total }: { counts: Counts; rest: number; total: number }) {
  return <div className="mt-1.5"><StackedBar slices={ANSWERS.map((a, k) => ({ key: a, label: LABEL[a], value: counts[k] }))} rest={rest} total={total} /></div>;
}

function Cell({ g, i }: { g: Group; i: number }) {
  const counts = g.counts[i];
  const total = base(g, i);
  const name = <span className="mb-1 block truncate text-caption text-muted lg:sr-only">{g.name}</span>;
  if (!counts || total === 0) return <div className="rounded-lg px-2.5 py-2 text-xs text-muted">{name}—</div>;
  const lead = leadingAnswer(counts);
  const share = lead ? counts[ANSWERS.indexOf(lead)] / total : 0;
  return <div className="rounded-lg px-2.5 py-2" title={ANSWERS.map((a, k) => `${LABEL[a]} ${pct(counts[k], total)}`).join(' · ')}
    style={lead ? { background: `color-mix(in srgb, ${TINT[lead]} ${Math.round(6 + share * 16)}%, transparent)` } : undefined}>
    {name}
    <div className="flex items-baseline justify-between gap-1.5">
      <span className={`text-xs ${lead ? TEXT[lead] : 'text-muted'}`}>{lead ? LABEL[lead] : 'Tied'}</span>
      {lead && <span className="font-mono text-sm font-semibold tabular-nums text-primary">{pct(counts[ANSWERS.indexOf(lead)], total)}</span>}
    </div>
    <MiniBar counts={counts} rest={g.noAnswer?.[i] ?? 0} total={total} />
  </div>;
}

function agreement(groups: Group[], i: number) {
  const leads = groups.map(g => g.counts[i] && leadingAnswer(g.counts[i]!)).filter(Boolean) as Answer[];
  const of = groups.filter(g => g.counts[i]).length;
  const tally = ANSWERS.map(a => ({ a, n: leads.filter(l => l === a).length })).filter(x => x.n > 0).sort((x, y) => y.n - x.n);
  return { of, tally };
}

export function Nu71Results({ vote, miners }: { vote: Vote; miners: MinerTally | null }) {
  const groups = buildGroups(vote, miners);
  // Full matrix from lg up; below that each question stacks its group cells.
  const cols = { '--nu71-cols': `minmax(11rem, 1.5fr) repeat(${groups.length}, minmax(0, 1fr))` } as React.CSSProperties;
  const grid = 'grid grid-cols-2 gap-1 sm:grid-cols-4 lg:[grid-template-columns:var(--nu71-cols)]';
  return <section aria-labelledby="nu71-results" className="rounded-2xl border border-cipher-border bg-cipher-card">
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-5 sm:pt-5">
      <h2 id="nu71-results" className="text-lg font-semibold text-primary">Results by group</h2>
      <Legend noBallot />
    </div>
    <p className="px-4 pt-1 text-sm text-secondary sm:px-5">Each cell shows the group’s leading answer. Select a question for exact counts.</p>

    <div className="mt-4">
      <div className="px-2 pb-2 sm:px-3">
        <div className={`${grid} hidden items-end border-b border-cipher-border px-2 pb-2 lg:grid`} style={cols}>
          <span className="font-mono text-caption uppercase tracking-wider text-muted">Question</span>
          {groups.map(g => <span key={g.key} className="px-2.5 text-xs font-medium leading-tight text-primary">{g.name}<span className="block font-mono text-caption font-normal text-muted">by {g.unit === 'ballots' ? 'ballot' : g.unit === 'blocks' ? 'block' : g.unit}</span></span>)}
        </div>
        {NU7_1_QUESTIONS.map((q, i) => {
          const { of, tally } = agreement(groups, i);
          return <details key={q.short} className="group border-b border-cipher-border-subtle last:border-0">
            <summary className={`${grid} ${SUMMARY_RESET} items-center rounded-lg px-2 py-3 lg:py-2`} style={cols}>
              <span className="col-span-2 mb-1 min-w-0 pr-2 sm:col-span-4 lg:col-span-1 lg:mb-0">
                <span className="flex items-baseline gap-2"><span className="font-mono text-xs text-muted">Q{i + 1}</span><span className="text-sm font-medium text-primary">{q.short}</span><Chevron /></span>
                {tally[0] && <span className="mt-0.5 block pl-7 text-xs text-muted"><span className={TEXT[tally[0].a]}>{LABEL[tally[0].a]}</span> leads in {tally[0].n} of {of} groups</span>}
              </span>
              {groups.map(g => <Cell key={g.key} g={g} i={i} />)}
            </summary>
            <div className="mx-2 mb-3 rounded-xl bg-glass-2 p-3 sm:p-4">
              <p className="text-sm text-secondary">{q.text}</p>
              <div className="overflow-x-auto"><table className="mt-3 w-full min-w-[34rem] text-sm">
                <thead><tr className="text-left text-xs text-muted">
                  <th className="py-1.5 pr-3 font-normal">Group</th>
                  {ANSWERS.map(a => <th key={a} className="py-1.5 pr-3 text-right font-normal">{LABEL[a]}</th>)}
                  <th className="py-1.5 pr-3 text-right font-normal">No ballot</th>
                  <th className="py-1.5 text-right font-normal">Counted</th>
                </tr></thead>
                <tbody>{groups.map(g => {
                  const c = g.counts[i];
                  const total = base(g, i);
                  return <tr key={g.key} className="border-t border-cipher-border-subtle">
                    <td className="py-1.5 pr-3 text-primary">{g.name}</td>
                    {ANSWERS.map((a, k) => <td key={a} className="py-1.5 pr-3 text-right font-mono tabular-nums text-secondary">{c ? <>{pct(c[k], total)} <span className="text-muted">· {g.format(c[k])}</span></> : '—'}</td>)}
                    <td className="py-1.5 pr-3 text-right font-mono tabular-nums text-muted">{g.noAnswer && c ? `${pct(g.noAnswer[i], total)} · ${g.format(g.noAnswer[i])}` : ''}</td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-muted">{c ? `${g.format(total)} ${g.unit}` : '—'}</td>
                  </tr>;
                })}</tbody>
              </table></div>
            </div>
          </details>;
        })}
      </div>
    </div>

    <div className="border-t border-cipher-border px-4 py-3 sm:px-5">
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted">
        {groups.map(g => <li key={g.key}>
          <span className="text-secondary">{g.name}</span> · {g.method} · {g.source.internal
            ? <Link href={g.source.href} className="text-brand-gold hover:underline">{g.source.label}</Link>
            : <a href={g.source.href} target="_blank" rel="noopener noreferrer" className="text-brand-gold hover:underline">{g.source.label} ↗</a>}
        </li>)}
      </ul>
      <p className="mt-2 text-xs text-muted">Advisory and non-binding. Coinholders are weighted by ZEC, panels by ballot, miners by block: miner shares are of all {int(MINER_POLL.endHeight - MINER_POLL.startHeight + 1)} blocks in the window. Panel tallies as posted in the <a href={NU7_1_RESULTS_TOPIC} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-primary">organizers’ results topic ↗</a>.</p>
    </div>
  </section>;
}
