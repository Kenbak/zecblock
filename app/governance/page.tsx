import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Tooltip } from '@/components/Tooltip';
import { buildPageMetadata, getNetwork } from '@/lib/seo';
import { getGovernanceCatalog } from '@/lib/governance-data';
import { GRANTS, isGrantsRound } from '@/lib/governance';
import { buildHub, type HubRow } from '@/lib/governance-hub';
import { CURRENT_GRANT_ROUND, grantPhase } from '@/lib/grant-rounds';
import { MINER_POLLS } from '@/lib/miner-poll';
import { fetchMinerTally } from '@/lib/miner-poll-data';
import { NU7_ROUND_ID } from '@/lib/nu7-vote-results';
import { PHASE_LABEL } from './GrantRoundOverview';
import { GovernanceShell, Freshness, SourceNote } from './GovernanceUI';
import { HowToVote } from './HowToVote';
import { StatusBadge, StatusIcon } from './VoteHeader';

// Keep the route's ISR clock explicit even when a concurrent banner/page shares
// the catalog promise created in a different request's cache context.
export const revalidate = 60;

const title = 'Zcash Governance: Votes & Results';
const description = 'Follow Zcash coinholder votes and retroactive grant rounds, review proposals, learn how to vote with shielded ZEC, and verify past results.';
export const generateMetadata = () => buildPageMetadata({ title: `${title} | ZecBlock`, description, path: '/governance', index: true, networks: ['mainnet'] });

const PAST_SHOWN = 5;
const ROW = 'group relative flex items-center gap-3 py-4';
/** Stretches a row's link over the whole row, so its tooltip can sit beside it instead of inside it. */
const ROW_LINK = 'after:absolute after:inset-0 group-hover:text-brand-gold focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-brand-gold/60';
const Arrow = () => <span className="shrink-0 text-lg leading-none text-muted group-hover:text-brand-gold" aria-hidden="true">›</span>;

function VoteRow({ row, strong = false }: { row: HubRow; strong?: boolean }) {
  return <li>
    <div className={ROW}>
      <StatusIcon tone={row.tone} />
      <div className="flex min-w-0 flex-1 flex-col gap-x-6 gap-y-1 sm:flex-row sm:items-center sm:justify-between">
        <h3 className={`min-w-0 text-primary ${strong ? 'text-base font-semibold' : 'text-sm font-medium'}`}><Link href={row.href} className={ROW_LINK}>{row.title}</Link></h3>
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums text-secondary">
          {row.badge && <StatusBadge label={row.badge} tone={row.tone} />}
          {row.when && <span className="inline-flex items-center gap-1.5">{row.when}{row.blocks && <span className="relative z-10 inline-flex"><Tooltip content={row.blocks} /></span>}</span>}
          {row.timeLeft && <span className="font-medium text-cipher-green">{row.timeLeft}</span>}
        </div>
      </div>
      <Arrow />
    </div>
    {row.parts && <ul className="-mt-2 pb-2 pl-8">{row.parts.map(part => <li key={part.key} className="group relative flex items-center gap-3 py-2 text-sm">
      <Link href={part.href} className={`w-14 shrink-0 font-medium text-primary ${ROW_LINK}`}>{part.label}</Link>
      <span className="min-w-0 flex-1 text-secondary">{part.detail}</span>
      {part.badge && <StatusBadge label={part.badge} tone={row.tone} />}
      {part.when && <span className="shrink-0 text-secondary">{part.when}</span>}
      <Arrow />
    </li>)}</ul>}
  </li>;
}

/** One box per category, so rows of different categories never read as one list. */
const BOX = 'rounded-xl border border-cipher-border bg-cipher-card px-4 sm:px-5';
const Rows = ({ rows, strong }: { rows: HubRow[]; strong?: boolean }) => <ul className="divide-y divide-cipher-border-subtle">{rows.map(row => <VoteRow key={row.key} row={row} strong={strong} />)}</ul>;
const Heading = ({ id, children }: { id: string; children: React.ReactNode }) => <h2 id={id} className="mb-3 text-lg font-semibold text-primary">{children}</h2>;

export default async function GovernancePage() {
  if (getNetwork() !== 'mainnet') notFound();
  const [catalog, ...tallies] = await Promise.all([getGovernanceCatalog(), ...MINER_POLLS.map(poll => fetchMinerTally(poll, revalidate))]);
  const now = Date.now();
  const { open, upcoming, past, unknown } = buildHub(catalog, MINER_POLLS.map((poll, i) => ({ poll, tally: tallies[i] })), now);
  // Before its ballot is registered, the announced grants round is known only from the official schedule.
  const { phase } = grantPhase(CURRENT_GRANT_ROUND, now);
  if (phase !== 'closed' && !catalog.votes.some(v => isGrantsRound(v.round))) {
    upcoming.unshift({ key: GRANTS.slug, href: `/governance/${GRANTS.slug}`, title: GRANTS.title, tone: 'upcoming', when: phase === 'voting' ? 'Ballot not yet available' : PHASE_LABEL[phase], endsAt: 0 });
  }
  // The NU7 archive has its own page and stays reachable when the voting chain does not answer.
  if (!catalog.votes.some(v => v.id === NU7_ROUND_ID)) past.push({ key: NU7_ROUND_ID, href: '/governance/nu7', title: 'NU7 Coinholder Vote', tone: 'closed', when: 'Closed 14 Sept 2026', endsAt: 0 });
  return <GovernanceShell title="Zcash Governance" description={description} subtitle="Coinholder votes, grant rounds and miner polls." path="/governance" back={false}>
    <Freshness catalog={catalog} />
    <div className="space-y-12">
      {unknown.length > 0 && <div className={BOX}><Rows rows={unknown} /></div>}
      <div>
        {open.length > 0 && <section aria-labelledby="active-votes">
          <Heading id="active-votes">Open votes</Heading>
          <div className={BOX}><Rows rows={open} strong /></div>
        </section>}
        <HowToVote plain />
      </div>
      {upcoming.length > 0 && <section aria-labelledby="upcoming-votes"><Heading id="upcoming-votes">Upcoming</Heading><div className={BOX}><Rows rows={upcoming} /></div></section>}
      {past.length > 0 && <section aria-labelledby="past-votes"><Heading id="past-votes">Past votes</Heading>
        <div className={BOX}><Rows rows={past.slice(0, PAST_SHOWN)} />
        {past.length > PAST_SHOWN && <details className="group/more border-t border-cipher-border-subtle">
          <summary className="cursor-pointer list-none py-4 text-sm font-medium text-secondary hover:text-primary group-open/more:hidden [&::-webkit-details-marker]:hidden">Show more</summary>
          <Rows rows={past.slice(PAST_SHOWN)} />
        </details>}</div>
      </section>}
    </div>
    <SourceNote />
  </GovernanceShell>;
}
