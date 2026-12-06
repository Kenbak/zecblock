import Link from 'next/link';
import { notFound } from 'next/navigation';
import { buildPageMetadata, getNetwork } from '@/lib/seo';
import { fetchMinerTally, type MinerTally } from '@/lib/miner-poll-data';
import { NU7_1_ROUND_ID } from '@/lib/nu7-1-poll';
import { MINER_POLL, MINER_POLL_BLOCKS, type MinerPollAnswer } from '@/lib/miner-poll';
import { BallotChips, MINER_POLL_PATH } from '@/components/MinerPollBallot';
import { PoolLogo } from '@/components/PoolLogo';
import { GovernanceShell } from '../GovernanceUI';
import { ResultsHeading, StatusBadge, VoteHeader } from '../VoteHeader';
import { Legend } from '../ResultBits';

export const revalidate = 30;

const title = 'NU7.1 Miner Sentiment Poll';
const description = 'Live tally of Zcash miner ballots on the five NU7.1 questions, read from the coinbase of every block from 3,591,200 to 3,629,650, with a breakdown by mining pool.';

export function generateMetadata() {
  if (getNetwork() !== 'mainnet') {
    return { title: 'Page Not Found | ZecBlock', description: 'The NU7.1 miner poll is only available on mainnet.', robots: { index: false, follow: false } };
  }
  return buildPageMetadata({
    title: `${title}: Live Tally by Pool | ZecBlock`,
    description,
    keywords: ['Zcash miner poll', 'NU7.1', 'miner sentiment', 'Zcash governance', 'coinbase ballot', 'Zcash Community Grants', 'ZCAP poll'],
    path: MINER_POLL_PATH,
    index: true,
    imageAlt: 'ZecBlock NU7.1 miner sentiment poll tally',
    networks: ['mainnet'],
  });
}

type Tally = MinerTally;
const fetchTally = fetchMinerTally;

const fmt = (n: number) => n.toLocaleString('en-US');
const pct = (n: number, d: number, digits = 2) => (d > 0 ? `${((n / d) * 100).toFixed(digits)}%` : '—');
const answers = (ballot: string) => ballot.split('') as MinerPollAnswer[];

const STATE_LABEL: Record<Tally['state'], string> = {
  upcoming: 'Opens soon',
  open: 'Voting open',
  confirming: 'Closed · confirming',
  final: 'Final',
};

const SEGMENTS = [
  { key: 'support', label: 'Support', bar: 'bg-cipher-green', dot: 'bg-cipher-green', text: 'text-cipher-green' },
  { key: 'oppose', label: 'Oppose', bar: 'bg-danger', dot: 'bg-danger', text: 'text-danger' },
  { key: 'abstain', label: 'Abstain', bar: 'bg-glass-18', dot: 'bg-glass-18', text: 'text-secondary' },
  { key: 'none', label: 'No ballot', bar: 'bg-glass-6', dot: 'bg-glass-6', text: 'text-muted' },
] as const;

function QuestionResult({ tally, index }: { tally: Tally; index: number }) {
  const q = MINER_POLL.questions[index];
  const counts = tally.questions[index].options.map(o => o.count);
  const answered = counts.reduce((s, c) => s + c, 0);
  const values = [...counts, Math.max(tally.observedBlocks - answered, 0)];
  const notMined = Math.max(tally.totalBlocks - tally.observedBlocks, 0);
  const lead = values.slice(0, 3).indexOf(Math.max(...values.slice(0, 3)));
  const tied = values.slice(0, 3).filter(v => v === values[lead]).length > 1;
  return (
    <div className="px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="min-w-0 text-sm text-primary"><span className="mr-3 font-mono text-xs text-muted">Q{index + 1}</span><span className="font-medium">{q.text}</span></h3>
        {answered > 0 && <span className="text-xs">{tied ? <span className="text-muted">Tied</span> : <><span className={SEGMENTS[lead].text}>{SEGMENTS[lead].label}</span> <span className="font-mono font-semibold tabular-nums text-primary">{pct(values[lead], tally.observedBlocks, 1)}</span></>}</span>}
      </div>
      <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-glass-4" role="img"
        aria-label={`${SEGMENTS.map((s, i) => `${s.label} ${fmt(values[i])} blocks`).join(', ')}${notMined ? `, ${fmt(notMined)} blocks not yet mined` : ''}`}>
        {values.map((v, i) => v > 0 && <div key={SEGMENTS[i].key} className={SEGMENTS[i].bar} style={{ width: `${(v / Math.max(tally.observedBlocks, 1)) * 100}%` }} />)}
      </div>
      <ul className="mt-2.5 space-y-1.5">
        {SEGMENTS.map((s, i) => <li key={s.key} className="flex items-baseline justify-between gap-x-3 text-sm">
          <span className="min-w-0"><span className={`mr-2 inline-block h-2 w-2 rounded-full align-middle ${s.dot}`} aria-hidden="true" /><span className="text-primary">{s.label}</span></span>
          <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{pct(values[i], tally.observedBlocks)} · {fmt(values[i])} blocks</span>
        </li>)}
      </ul>
    </div>
  );
}

export default async function MinerPollPage() {
  if (getNetwork() !== 'mainnet') notFound();
  const tally = await fetchTally();
  const links = MINER_POLL.links;

  return (
    <GovernanceShell title={title} description={description} path={MINER_POLL_PATH}>
      <div className="space-y-6">
        <VoteHeader
          status={<StatusBadge label={tally ? STATE_LABEL[tally.state] : 'Tally unavailable'} muted={!tally} />}
          when={<>Blocks <span className="font-mono text-primary">{fmt(MINER_POLL.startHeight)}–{fmt(MINER_POLL.endHeight)}</span></>}
          action={<Link href={`/governance/${NU7_1_ROUND_ID}`} className="hover:underline">Coinholders &amp; panels →</Link>}
          notice={!tally ? <>The count could not be loaded. This does not mean no ballots were cast. Check the <a className="underline" href={links.officialTally}>official tally ↗</a>.</>
            : tally.observedBlocks < tally.expectedObservedBlocks ? `${fmt(tally.expectedObservedBlocks - tally.observedBlocks)} blocks in the window are not indexed yet, so this count is incomplete.` : null}
          metrics={tally ? [
            { label: 'Ballots', value: fmt(tally.blocksWithBallot), note: `of ${fmt(tally.observedBlocks)} blocks mined` },
            { label: 'Participation', value: pct(tally.blocksWithBallot, tally.totalBlocks, 1), note: `of all ${fmt(tally.totalBlocks)} blocks` },
            { label: 'Questions', value: MINER_POLL.questions.length, note: 'One ballot per block' },
            { label: 'Chain tip', value: <Link href={`/block/${tally.tipHeight}`} prefetch={false} className="hover:text-brand-gold">{fmt(tally.tipHeight)}</Link>,
              note: tally.state === 'upcoming' ? `${fmt(MINER_POLL.startHeight - tally.tipHeight)} blocks to go` : tally.state === 'final' ? 'Final: 100 confirmations' : tally.state === 'confirming' ? 'Final at 100 confirmations' : `${fmt(MINER_POLL.endHeight - tally.tipHeight)} blocks left` },
          ] : []} />

        {tally && (
          <section aria-labelledby="questions-heading">
            <ResultsHeading id="questions-heading" aside={tally.observedBlocks > 0 ? <Legend noBallot /> : undefined}>{tally.observedBlocks > 0 ? 'Results' : 'Questions'} · {MINER_POLL.questions.length}</ResultsHeading>
            {tally.observedBlocks > 0
              ? <div className="divide-y divide-cipher-border-subtle overflow-hidden rounded-xl border border-cipher-border bg-cipher-card">{MINER_POLL.questions.map((_, i) => <QuestionResult key={i} tally={tally} index={i} />)}</div>
              : <ol className="space-y-2 rounded-xl border border-cipher-border bg-cipher-card p-4 text-sm text-secondary sm:p-5">
                  {MINER_POLL.questions.map((q, i) => <li key={i}><span className="mr-2 font-mono text-xs text-muted">Q{i + 1}</span>{q.text}</li>)}
                  <li className="pt-2 text-xs text-muted">Results appear here once block {fmt(MINER_POLL.startHeight)} is mined.</li>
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
                  <th className="py-2 font-normal">Latest ballot (Q1–Q5)</th>
                </tr></thead>
                <tbody>
                  {tally.pools.map(p => (
                    <tr key={p.pool ?? 'unattributed'} className="border-b border-cipher-border-subtle last:border-0">
                      <td className="py-2.5 pr-4"><span className={`inline-flex items-center gap-2 whitespace-nowrap ${p.pool ? 'text-primary' : 'text-muted'}`}>{p.pool && <PoolLogo name={p.pool} />}{p.pool ?? 'Unattributed'}</span></td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-secondary">{fmt(p.blocks)}</td>
                      <td className="hidden py-2.5 pr-4 text-right font-mono tabular-nums text-secondary sm:table-cell">{fmt(p.ballots)}</td>
                      <td className="py-2.5">{p.latest
                        ? <span className="inline-flex items-center gap-2"><BallotChips answers={answers(p.latest.ballot)} /><Link href={`/block/${p.latest.height}`} prefetch={false} className="font-mono text-xs text-muted hover:text-primary">#{fmt(p.latest.height)}</Link></span>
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
                  <BallotChips answers={answers(b.ballot)} />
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
            <li>Run by the Zcash Foundation alongside the <a className="text-brand-gold hover:underline" href={links.zcapPoll}>ZCAP NU7.1 poll</a>. Miners vote by putting a ballot in the coinbase of each block they mine.</li>
            {tally && tally.memoUncheckedBlocks > 0 && <li>{fmt(tally.memoUncheckedBlocks)} blocks pay the coinbase to a shielded address and carry no ballot in the script. A ballot in their coinbase memo would count in the official tally; ZecBlock does not read memo ballots yet.</li>}
            <li>A ballot is the text <code className="text-primary">zpoll:nu7-1:</code> followed by one character per question: <code>1</code> Support, <code>2</code> Oppose, <code>3</code> Abstain, <code>-</code> no answer, ending with <code>/</code>.</li>
            <li>ZecBlock reads the coinbase script data of every canonical block in the window and counts the first valid ballot, following the <a className="text-brand-gold hover:underline" href={links.zip}>draft ZIP</a>.</li>
            <li>The ZIP measures results against all {fmt(MINER_POLL_BLOCKS)} blocks in the window. While voting is open, shares are of the blocks mined so far. A block without a ballot answers no question.</li>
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
