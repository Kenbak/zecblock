import { CopyableValue, CopyableCommand } from '../CopyableValue';
import { ProposalList } from '../ProposalList';
import { StatusBadge, VoteHeader, compactZec } from '../VoteHeader';
import { getParticipationStats, NU7_RESULTS_BASE, NU7_SNAPSHOT_SUPPLY, NU7_ROUND_ID, NU7_SUMMARY_URL, NU7_TALLY_URL, NU7_VERIFY_COMMAND, ZEC_PER_VOTE_UNIT, type VoteResults as Results } from '@/lib/nu7-vote-results';
import { roundSubmissions } from '@/lib/vote-submissions';

const CLOSED = '14 Sept 2026, 19:00 UTC';

export function VoteResults({ results }: { results: Results }) {
  const published = results.state === 'published';
  const participation = getParticipationStats(results);
  const submissions = participation ? roundSubmissions(NU7_ROUND_ID) : null;
  const count = (n: number) => n.toLocaleString('en-US');
  const thresholdMet = results.proposals.some(p => p.options.reduce((s, o) => s + o.total_value, 0) * ZEC_PER_VOTE_UNIT >= 1_000_000);
  const proposals = results.proposals.map(p => ({ ...p, options: p.options.map(o => ({ ...o, description: o.description ?? '' })) }));
  return (
    <section className="mb-8" aria-labelledby="results-heading">
      <h2 id="results-heading" className="sr-only">{published ? 'Published results' : 'Results'}</h2>
      <VoteHeader
        status={<StatusBadge tone={published ? 'closed' : results.state === 'pending' ? 'counting' : 'problem'} label={published ? 'Results published' : results.state === 'pending' ? 'Awaiting final results' : 'Results temporarily unavailable'} />}
        when={<>Closed <span className="font-mono text-primary">{CLOSED}</span></>}
        action={<a href="#verify-results" className="hover:underline">Verify the tally ↓</a>}
        notice={published ? null : 'A complete finalized tally could not be confirmed. This does not mean zero votes were cast. Reload this page or check the source links below.'}
        metrics={participation ? [
          { label: 'ZEC voted', value: compactZec(participation.maxZec), note: `${participation.minShare.toFixed(1)}–${participation.maxShare.toFixed(1)}% of Ironwood` },
          { label: 'Wallets (max)', value: submissions ? count(submissions.delegations) : '—', note: 'Voting registrations' },
          { label: 'Questions', value: proposals.length, note: <>1M ZEC threshold <strong className={thresholdMet ? 'font-medium text-cipher-green' : 'font-medium text-primary'}>{thresholdMet ? 'met' : 'not met'}</strong></> },
          { label: 'Snapshot block', value: <a href={`/block/${NU7_SNAPSHOT_SUPPLY.height}`} className="hover:text-brand-gold">{NU7_SNAPSHOT_SUPPLY.height.toLocaleString('en-US')}</a>, note: 'Eligibility snapshot' },
        ] : []} />

      {proposals.length > 0 && <ProposalList proposals={proposals} published={published} zecPerUnit={ZEC_PER_VOTE_UNIT} />}

      <details id="verify-results" className="group mt-6 rounded-xl border border-cipher-border" aria-labelledby="verify-heading">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden sm:px-5">
          <span id="verify-heading" className="text-sm font-semibold text-primary">Sources &amp; independent verification <span className="ml-1 inline-block text-muted transition-transform group-open:rotate-90" aria-hidden="true">›</span></span>
          <span className="font-mono text-xs text-muted">Round {NU7_ROUND_ID.slice(0, 8)}…</span>
        </summary>
        <div className="space-y-4 border-t border-cipher-border-subtle px-4 pb-4 pt-3 text-xs leading-relaxed text-secondary sm:px-5">
          <p>Published by the voting-chain API. ZecBlock has not independently verified this tally. Run the check on your own synced zvote-1 node; no wallet, keys or funds needed.</p>
          <div className="space-y-1"><p className="text-muted">Voting round · NU7 Scope</p><CopyableValue value={NU7_ROUND_ID} label="voting round ID" /></div>
          <CopyableCommand command={NU7_VERIFY_COMMAND} label="Verify tally command" />
          <p>The report should name the round above and show <code>SESSION_STATUS_FINALIZED</code>, <code>verified: true</code> and all 19 question/option checks with <code>claimed_total</code> values matching the raw tally. It checks totals against encrypted accumulators and validator partial decryptions; it does not reveal ballots or constitute a full protocol audit.</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-brand-gold">
            <a className="hover:underline" href={NU7_SUMMARY_URL}>Question labels &amp; totals (JSON) ↗</a>
            <a className="hover:underline" href={NU7_TALLY_URL}>Raw finalized tally (JSON) ↗</a>
            <a className="hover:underline" href="https://tally.valargroup.org">Node setup guide ↗</a>
            <a className="hover:underline" href="https://github.com/valargroup/vote-sdk/blob/7c59b7cc32593ec1a596b8a007431313d7c568a5/x/vote/client/cli/query.go">Verifier source ↗</a>
          </div>
          {participation && <div className="space-y-2 border-t border-cipher-border-subtle pt-3">
            <p className="font-medium text-primary">Snapshot comparison</p>
            <p>Compared with {participation.snapshotZec.toLocaleString('en-US', { maximumFractionDigits: 8 })} ZEC in Ironwood at <a className="text-primary underline underline-offset-4" href={`/block/${NU7_SNAPSHOT_SUPPLY.height}`}>snapshot block {NU7_SNAPSHOT_SUPPLY.height.toLocaleString('en-US')}</a> (Aug 24, 2026, 19:18:03 UTC). This is not an exact eligible-voter turnout rate.</p>
            <CopyableValue value={NU7_SNAPSHOT_SUPPLY.hash} label="snapshot block hash" />
            <CopyableCommand command={`getblock "${NU7_SNAPSHOT_SUPPLY.hash}" 1`} label="Snapshot RPC command" />
            <p>On a Zcash mainnet node, Ironwood in <code>valuePools</code> has <code>chainValueZat = {NU7_SNAPSHOT_SUPPLY.ironwoodZatoshi}</code>; divide by 100,000,000 for ZEC.</p>
          </div>}
          {submissions && <div className="space-y-2 border-t border-cipher-border-subtle pt-3">
            <p className="font-medium text-primary">How many wallets voted?</p>
            <p>Wallets register notes in bundles of up to five. This round recorded {count(submissions.delegations)} registrations{submissions.votes ? <>, {count(submissions.votes)} encrypted votes</> : null} and {count(submissions.revealedShares)} revealed vote shares, so {count(submissions.delegations)} is at most this many wallets and not a count of people. Ballots are private, so no exact voter count exists. Cross-check: the round’s <a className="text-primary underline underline-offset-4" href={`${NU7_RESULTS_BASE}/commitment-tree/${NU7_ROUND_ID}/latest`}>commitment tree</a> holds {count(submissions.treeLeaves)} entries (counted Nov 18, 2026).</p>
          </div>}
          <p className="border-t border-cipher-border-subtle pt-3 text-muted">Each tally unit is 12,500,000 zatoshi (0.125 ZEC), per the <a className="underline underline-offset-4" href="https://github.com/valargroup/vote-sdk/blob/7c59b7cc32593ec1a596b8a007431313d7c568a5/ui/src/App.tsx#L2958">voting software’s conversion</a>. The threshold applies to at least one question, including abstentions. Responses are cached for up to five minutes.</p>
        </div>
      </details>
    </section>
  );
}
