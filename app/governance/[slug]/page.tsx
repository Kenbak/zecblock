import Link from 'next/link';
import { CopyableValue, CopyableCommand } from '../CopyableValue';
import { notFound, permanentRedirect } from 'next/navigation';
import { buildPageMetadata, getNetwork } from '@/lib/seo';
import { getGovernanceCatalog, getLiveShares } from '@/lib/governance-data';
import { GOVERNANCE_API, catalogDirectoryIsStale, grantRoundOf, isGrantsRound, roundHex } from '@/lib/governance';
import { grantPhase, grantRoundBySlug } from '@/lib/grant-rounds';
import { GrantRoundStepper, GrantRoundStats, GetReadyToVote } from '../GrantRoundOverview';
import { GrantProposalCatalog } from '../GrantProposalCatalog';
import { GrantRoundParts } from '../GrantRoundParts';
import { grantParts, partSnapshots } from '@/lib/grant-parts';
import { NU7_ROUND_ID } from '@/lib/nu7-vote-results';
import { roundSubmissions } from '@/lib/vote-submissions';
import { getLiveRegistrations } from '@/lib/vote-registrations-data';
import { GovernanceShell, Status, Freshness, SourceNote } from '../GovernanceUI';
import { VoteHeader, compactZec, timeLeft, type VoteMetric } from '../VoteHeader';
import { ProposalList } from '../ProposalList';
import { HowToVote } from '../HowToVote';
import { Nu71Results } from '../Nu71Results';
import { NU7_1_RESULTS_TOPIC, NU7_1_ROUND_ID, NU7_1_SUMMARY } from '@/lib/nu7-1-poll';
import { MINER_POLL } from '@/lib/miner-poll';
import { fetchMinerTally } from '@/lib/miner-poll-data';

export const revalidate = 60;

type Props = { params: Promise<{ slug: string }> };
const validSlug = (slug: string) => Boolean(grantRoundBySlug(slug)) || /^[a-f0-9]{64}$/.test(slug);

async function resolve(slug: string) {
  const catalog = await getGovernanceCatalog();
  const grants = grantRoundBySlug(slug);
  const matches = catalog.votes.filter(v => grants ? isGrantsRound(v.round, grants) : v.id === slug);
  const vote = matches.length === 1 && !grants?.splitBallots ? matches[0] : undefined;
  return { catalog, vote, grants };
}

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  if (!validSlug(slug) || getNetwork() !== 'mainnet') return buildPageMetadata({ title: 'Vote Not Found | ZecBlock', description: 'This vote could not be found.', path: '/governance', canonical: false, index: false });
  const { vote, catalog, grants } = await resolve(slug);
  if (!vote && !grants && !catalogDirectoryIsStale(catalog, Date.now())) notFound();
  const title = vote?.title ?? (grants ? `${grants.title}: ${grants.proposals.length ? `${grants.proposals.length} Proposals & ` : ''}Vote Schedule` : 'Vote temporarily unavailable');
  return buildPageMetadata({ title: `${title} | ZecBlock`, description: vote ? ((vote.id === NU7_1_ROUND_ID ? NU7_1_SUMMARY : vote.description.slice(0, 220)) || `Explore ${vote.title}: ballot options, published results, and independent tally verification.`) : grants ? `${grants.description} Browse every request and filter by category.` : 'Vote data is temporarily unavailable.', path: vote?.href ?? `/governance/${slug}`, index: Boolean(vote) || Boolean(grants), networks: ['mainnet'] });
}

export default async function VotePage({ params }: Props) {
  if (getNetwork() !== 'mainnet') notFound();
  const { slug } = await params;
  if (!validSlug(slug)) notFound();
  if (slug === NU7_ROUND_ID) permanentRedirect('/governance/nu7');
  const { catalog, vote, grants } = await resolve(slug);
  if (vote && vote.href !== `/governance/${slug}`) permanentRedirect(vote.href);
  if (!vote && !grants) {
    if (!catalogDirectoryIsStale(catalog, Date.now())) notFound();
    return <GovernanceShell title="Vote temporarily unavailable" description="The voting directory could not be reached. Please try again shortly." path={`/governance/${slug}`}><p className="break-all font-mono text-xs text-muted">Round {slug}</p><Freshness catalog={catalog} /></GovernanceShell>;
  }
  if (!vote && grants) {
    const now = Date.now();
    const { phase } = grantPhase(grants, now);
    const stale = catalogDirectoryIsStale(catalog, now);
    // Several registered ballots have no single page to redirect to: list them here.
    const parts = grantParts(catalog.votes, grants);
    const registered = parts.length > 0;
    return <GovernanceShell title={grants.title} description={grants.description} path={`/governance/${grants.slug}`}>
      <GrantRoundStepper round={grants} now={now} registered={registered} ballots={parts.length} catalogHref={grants.proposals.length ? '#proposal-catalog' : undefined} />
      <GrantRoundParts parts={parts} now={now} />
      {grants.proposals.length > 0 && <GrantRoundStats round={grants} ballots={parts.length} />}
      {phase !== 'closed' && !stale && (!registered || parts.some(part => part.state === 'upcoming')) && <GetReadyToVote round={grants} snapshots={partSnapshots(parts)} />}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-cipher-border p-4 sm:p-5"><h2 className="text-sm font-semibold text-primary">How coinholders decide</h2>
          <ul className="mt-3 space-y-1.5 text-sm text-secondary">{grants.ballotOptions.map(option => <li key={option}>{option}</li>)}</ul>
          <p className="mt-3 text-xs leading-relaxed text-muted">{grants.ballotNote} The Key-Holder Organizations sign payouts from the Coinholder-Controlled Fund and can veto in exceptional cases; they cannot override a coinholder rejection.</p>
        </section>
        <section className="rounded-xl border border-cipher-border p-4 sm:p-5"><h2 className="text-sm font-semibold text-primary">Follow the vote here</h2>
          <p className="mt-3 text-sm leading-relaxed text-secondary">{registered ? `This round is split into separate ballots. Open each one above for its snapshot block, status and any published tally.`
            : `${stale ? 'The voting directory is temporarily unavailable, so a matching registered ballot could not be checked.' : 'No matching ballot is registered on the voting chain yet.'} When it is, this page moves to the live ballot with its snapshot block, status and published tally.`}</p>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs"><a href={grants.source} target="_blank" rel="noopener noreferrer" className="text-brand-gold hover:underline">Organizer announcement ↗</a><a href={grants.callForProposals} target="_blank" rel="noopener noreferrer" className="text-secondary hover:underline">Call for proposals ↗</a><Link href="/calendar" className="text-secondary hover:underline">Zcash calendar →</Link></div>
          <p className="mt-3 text-xs leading-relaxed text-muted">Disclosure: the team behind ZecBlock has an application in this round. Every proposal uses the same presentation.</p>
        </section>
      </div>
      {grants.proposals.length > 0 && <GrantProposalCatalog proposals={grants.proposals} source={grants.source} />}
      <div className="mt-6"><HowToVote /></div>
      <Freshness catalog={catalog} /><SourceNote />
    </GovernanceShell>;
  }
  if (!vote) notFound();
  const published = vote.state === 'results';
  const curated = grantRoundOf(vote.round);
  const parts = curated ? grantParts(catalog.votes, curated) : [];
  const snapshotHash = roundHex(vote.round.snapshot_blockhash);
  const open = vote.state === 'active';
  // Finalized rounds use reviewed, pinned counts; others are read from the chain and omitted when not established.
  const pinned = published ? roundSubmissions(vote.id) : null;
  const registrations = pinned ? pinned.delegations
    : open || vote.state === 'tallying' || published ? await getLiveRegistrations(vote.id, vote.round.proposals.length, open) : null;
  const command = `svoted query vote verify-tally ${vote.id} \\\n  --node tcp://localhost:26657 --output json`;
  const nu71 = vote.id === NU7_1_ROUND_ID;
  // Voting happens in wallets; the organizer's own thread is the authoritative public reference.
  // (Valar's voting site root is retired.) Only the community forum is linked from ballot data.
  const discussion = /^https:\/\/forum\.zcashcommunity\.com\//.test(vote.round.discussion_url) ? vote.round.discussion_url : null;
  const organizerLink = nu71 ? { href: NU7_1_RESULTS_TOPIC, label: 'Organizers’ results' } : discussion ? { href: discussion, label: 'Organizer discussion' } : null;
  const miners = nu71 ? await fetchMinerTally(MINER_POLL, revalidate) : null;
  // Open and tallying rounds: revealed-share counts are public before ZEC weights are.
  const liveShares = open || vote.state === 'tallying' ? await getLiveShares(vote.round) : null;
  const deadline = new Date(vote.round.vote_end_time * 1000).toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const stateNote = vote.state === 'active' ? 'Voting is open. Cast your vote in a supported wallet; ZEC amounts stay encrypted until the tally.'
    : vote.state === 'tallying' ? 'Voting has closed. The tally is being prepared; no final results yet.'
    : vote.state === 'failed' ? 'The voting ceremony failed or the tally timed out. This round has no complete result.'
    : vote.state === 'upcoming' ? 'The voting round is registered and preparing to open.'
    : vote.state === 'unavailable' ? 'A complete matching tally is not available. Partial totals are not shown as final.' : null;
  // Some ballots repeat their title as the description; the curated round summary reads better.
  const intro = nu71 ? NU7_1_SUMMARY : curated && (!vote.description.trim() || vote.description.trim() === vote.title.trim()) ? curated.description : vote.description;
  const now = Date.now();
  const unit = curated ? 'proposal' : 'question';
  const peakZec = published ? Math.max(...vote.proposals.map(p => p.options.reduce((n, o) => n + o.total_value, 0))) * (vote.zecPerUnit ?? 1) : null;
  const first: VoteMetric = open
    ? { label: 'Time left', value: timeLeft(vote.round.vote_end_time * 1000, now) || '—', note: 'Voting is open' }
    : { label: 'ZEC voted', value: peakZec !== null ? compactZec(peakZec) : '—',
      note: peakZec !== null ? `Highest on one ${unit}` : vote.state === 'tallying' ? 'Published after the tally' : vote.state === 'upcoming' ? 'Voting not open yet' : 'No complete result' };
  const metrics: VoteMetric[] = [
    first,
    { label: 'Wallets (max)', value: registrations ? registrations.toLocaleString('en-US') : '—', note: registrations ? `Voting registrations${open ? ' so far' : ''}` : 'Not established' },
    { label: curated ? 'Proposals' : 'Questions', value: vote.proposals.length, note: nu71 ? '7 groups compared' : parts.length > 1 ? `Of ${parts.reduce((n, part) => n + part.proposals.length, 0)} in the whole round` : curated ? 'Each voted separately' : 'ZEC-weighted ballots' },
    { label: 'Snapshot block', value: <Link href={`/block/${vote.round.snapshot_height}`} prefetch={false} className="hover:text-brand-gold">{vote.round.snapshot_height.toLocaleString('en-US')}</Link>, note: 'Eligibility snapshot' },
  ];
  return <GovernanceShell title={vote.title} description={intro} subtitle={intro.trim() === vote.title.trim() ? null : intro} path={vote.href}>
    <VoteHeader
      status={<Status state={vote.state} />}
      when={<>{published || vote.state === 'tallying' || vote.state === 'failed' ? 'Closed' : 'Closes'} <span className="font-mono text-primary">{deadline} UTC</span></>}
      action={open || vote.state === 'upcoming'
        ? <a href="#how-to-vote" className="hover:underline">How to vote ↓</a>
        : organizerLink && <a href={organizerLink.href} target="_blank" rel="noopener noreferrer" className="hover:underline">{organizerLink.label} ↗</a>}
      notice={open ? null : stateNote}
      metrics={metrics} />
    <GrantRoundParts parts={parts} now={now} currentId={vote.id} />
    {curated && !published && <div className="mt-6"><GrantRoundStepper round={curated} now={now} registered ballots={parts.length} catalogHref={curated.proposals.length ? '#proposal-catalog' : undefined} /></div>}
    {curated && curated.proposals.length > 0 && <GrantRoundStats round={curated} ballots={parts.length} />}
    {curated && vote.state === 'upcoming' && <GetReadyToVote round={curated} snapshots={[{ label: 'This ballot', height: vote.round.snapshot_height }]} />}
    {nu71 && published
      ? <div className="mt-6"><Nu71Results vote={vote} miners={miners} /></div>
      : <ProposalList proposals={liveShares?.proposals ?? vote.proposals} published={published} live={Boolean(liveShares)} zecPerUnit={vote.zecPerUnit} variant={curated ? 'grants' : 'poll'} curated={curated?.proposals} otherParts={parts.filter(part => part.id !== vote.id).map(({ label, href, proposals }) => ({ label, href, proposals }))} />}
    {curated && <p className="mt-2 text-xs leading-relaxed text-muted">{curated.ballotNote} Disclosure: the team behind ZecBlock has applications in this round; every proposal receives the same presentation.</p>}
    {nu71 && vote.description && <details className="mt-4 text-xs text-muted"><summary className="cursor-pointer">Ballot instructions from the organizers</summary><p className="mt-2 max-w-3xl leading-relaxed text-secondary">{vote.description}</p></details>}
    {curated && curated.proposals.length > 0 && !published && !liveShares && <GrantProposalCatalog proposals={curated.proposals} source={curated.source} />}
    {(vote.state === 'active' || vote.state === 'upcoming') && <div className="mt-6"><HowToVote snapshotHeight={vote.round.snapshot_height} roundId={vote.id} /></div>}
    <details id="verify" className="group mt-6 rounded-xl border border-cipher-border">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden sm:px-5">
        <span className="text-sm font-semibold text-primary">Sources &amp; independent verification <span className="ml-1 inline-block text-muted transition-transform group-open:rotate-90" aria-hidden="true">›</span></span>
        {published ? <span className="text-xs text-cipher-green">✓ Tally matches the published summary</span> : <span className="font-mono text-xs text-muted">Round {vote.id.slice(0, 8)}…</span>}
      </summary>
      <div className="border-t border-cipher-border-subtle px-4 pb-4 sm:px-5">
        <dl className="mt-3 space-y-3 text-xs"><div><dt className="text-muted">Voting round · zvote-1</dt><dd className="mt-1"><CopyableValue value={vote.id} label="voting round ID" /></dd></div><div><dt className="text-muted">Zcash snapshot · block {vote.round.snapshot_height.toLocaleString('en-US')}</dt><dd className="mt-1"><CopyableValue value={snapshotHash} label="snapshot block hash" /></dd></div></dl>
        <div className="mt-4 flex flex-wrap gap-4 text-xs text-brand-gold"><a href={`${GOVERNANCE_API}/vote-summary/${vote.id}`} target="_blank" rel="noopener noreferrer">API summary ↗</a><a href={`${GOVERNANCE_API}/tally-results/${vote.id}`} target="_blank" rel="noopener noreferrer">Raw tally ↗</a><a href="https://tally.valargroup.org" target="_blank" rel="noopener noreferrer">Verification guide ↗</a></div>
        <p className="mt-4 text-xs leading-relaxed text-muted">ZecBlock checks that the raw tally matches the API summary for every option. For independent verification, sync your own voting-chain node and run:</p>
        <div className="mt-3"><CopyableCommand command={command} label="Verify tally command" /></div>
      </div>
    </details>
    <Freshness catalog={catalog} /><SourceNote />
  </GovernanceShell>;
}
