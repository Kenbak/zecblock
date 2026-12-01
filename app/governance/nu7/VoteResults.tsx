import { CopyableValue, CopyableCommand } from '../CopyableValue';
import { ProposalList } from '../ProposalList';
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
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-cipher-border bg-cipher-card px-4 py-3 text-xs text-secondary">
        <span className={`inline-flex shrink-0 rounded-md border px-2 py-1 font-mono text-caption uppercase tracking-wider ${published ? 'border-brand-gold/30 bg-brand-gold/5 text-brand-gold' : 'border-cipher-border text-secondary'}`}>{published ? 'Results published' : results.state === 'pending' ? 'Awaiting final results' : 'Results temporarily unavailable'}</span>
        <span>Closed <span className="font-mono text-primary">{CLOSED}</span></span>
        {submissions && <span title="A wallet registers its notes in bundles of up to five, so this is an upper limit on wallets, not a count of people."><span className="font-mono text-primary">{count(submissions.delegations)}</span> wallet registrations</span>}
        {published && <span>1,000,000 ZEC threshold: <strong className={thresholdMet ? 'text-cipher-green' : 'text-primary'}>{thresholdMet ? 'met' : 'not met'}</strong></span>}
        <a href="#verify-results" className="ml-auto text-brand-gold hover:underline">Verify the tally ↓</a>
        {!published && <p className="basis-full text-sm">A complete finalized tally could not be confirmed. This does not mean zero votes were cast. Reload this page or check the source links below.</p>}
      </div>

      {participation && <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 px-1 text-xs sm:flex sm:flex-wrap">
        <div><dt className="inline text-muted">ZEC per question </dt><dd className="inline font-mono text-primary">~{(participation.maxZec / 1_000_000).toFixed(2)}M</dd></div>
        <div><dt className="inline text-muted">Ironwood at snapshot </dt><dd className="inline font-mono text-primary">{(participation.snapshotZec / 1_000_000).toFixed(2)}M ZEC</dd></div>
        <div><dt className="inline text-muted">Share of snapshot supply </dt><dd className="inline font-mono text-brand-gold">{participation.minShare.toFixed(1)}–{participation.maxShare.toFixed(1)}%</dd></div>
      </dl>}

      {proposals.length > 0 && <ProposalList proposals={proposals} published={published} zecPerUnit={ZEC_PER_VOTE_UNIT} />}

      <details id="verify-results" className="group mt-6 rounded-xl border border-cipher-border" aria-labelledby="verify-heading">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden sm:px-5">
          <span id="verify-heading" className="text-sm font-semibold text-primary">Sources &amp; independent verification <span className="ml-1 inline-block text-muted transition-transform group-open:rotate-90" aria-hidden="true">›</span></span>
          <span className="font-mono text-xs text-muted">Round {NU7_ROUND_ID.slice(0, 8)}… · Snapshot block {NU7_SNAPSHOT_SUPPLY.height.toLocaleString('en-US')}</span>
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
