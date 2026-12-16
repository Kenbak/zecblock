'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { StakingDayBanner } from '@/components/StakingDayBanner';
import { CopyButton } from '@/components/CopyButton';
import { HashLink } from '@/components/ui/HashLink';
import { PageHeader, SectionHeader } from '@/components/ui/SectionHeader';
import { CURRENCY } from '@/lib/config';
import { displayPubkey } from '@/lib/utils';
import { getFinalizerLabel, finalizerAvatarStyle } from '@/lib/finalizer-labels';
import { FinalizerAddress } from '@/components/crosslink/FinalizerAddress';
import { finalizerAddressMap } from '@/lib/finalizer-address';
import { participationByKey, PARTICIPATION_QUERY, PARTICIPATION_REFRESH_MS } from '@/lib/crosslink-participation';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useCrosslinkStatus, type CrosslinkLiveness, type CrosslinkRosterMember } from '@/hooks/useCrosslinkStatus';

type RosterMember = CrosslinkRosterMember;

interface ValidatorData {
  roster: RosterMember[];
  finalizerCount: number;
  candidateCount: number;
  totalStakeZec: number;
  activeStakeZec: number | null;
  finalizedHeight: number;
  tipHeight: number;
  liveness?: CrosslinkLiveness;
}

export default function ValidatorsPage() {
  const [filter, setFilter] = useState('');
  const [expiredObservation, setExpiredObservation] = useState<string | null>(null);
  // The roster comes from the shared /v1/crosslink poll (one loop with the
  // stats bar and banners); participation is one batch request for the whole
  // roster, shared with the home roster preview. A participation failure only
  // blanks the Voting column.
  const status = useCrosslinkStatus();
  const participationQuery = useApiQuery<unknown>('/v1/crosslink/participation', PARTICIPATION_QUERY, { refreshInterval: PARTICIPATION_REFRESH_MS });
  const participation = participationByKey(participationQuery.data);
  // A failed refresh hides the stale roster and its observations, as before.
  const json = status.error ? null : status.data;
  const data: ValidatorData | null = json ? {
    roster: json.roster || [],
    finalizerCount: json.finalizerCount || 0,
    candidateCount: json.candidateCount ?? json.roster?.length ?? 0,
    totalStakeZec: json.totalStakeZec || 0,
    activeStakeZec: typeof json.activeStakeZec === 'number' ? json.activeStakeZec : null,
    finalizedHeight: json.finalizedHeight || 0,
    tipHeight: json.tipHeight || 0,
    liveness: json.liveness || undefined,
  } : null;
  const loading = status.loading;
  const error = status.error;

  const observedAt = data?.liveness?.observedAt;
  const observationAge = observedAt ? Date.now() - Date.parse(observedAt) : NaN;
  // The API accepts a 60-second native snapshot and caches it for 30 seconds.
  const observationCurrent = expiredObservation !== observedAt && Number.isFinite(observationAge) && observationAge >= -5000 && observationAge <= 90000;
  useEffect(() => {
    if (!observedAt) return;
    const remaining = Date.parse(observedAt) + 90000 - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) return;
    // Expire even if a foreground refresh never resolves. A new observation
    // has its own timestamp, so an old expiry cannot hide a replacement.
    const timer = setTimeout(() => setExpiredObservation(observedAt), remaining + 1);
    // Background tabs throttle timers; re-check the age as soon as the tab
    // is visible again, before the shared poll's replacement arrives.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() > Date.parse(observedAt) + 90000) setExpiredObservation(observedAt);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [observedAt]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <PageHeader
        eyebrow="FINALIZERS"
        title="Finalizers"
        subtitle="Voting finalizers and delegated-stake candidates on Crosslink"
      />

      <div className="mb-6">
        <StakingDayBanner />
      </div>

      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
          <div className="card p-4 text-center min-w-0">
            <span className="text-caption font-mono text-muted uppercase tracking-wider block mb-1">Finalizers</span>
            <span className="text-xl sm:text-2xl font-mono font-semibold text-primary tabular-nums whitespace-nowrap">{data.finalizerCount}</span>
            <span className="text-caption font-mono text-muted block">{data.candidateCount} candidates</span>
          </div>
          <div className="card p-4 text-center min-w-0">
            <span className="text-caption font-mono text-muted uppercase tracking-wider block mb-1">Voting Stake</span>
            <span className="text-xl sm:text-2xl font-mono font-semibold text-primary tabular-nums whitespace-nowrap">
              {/* Whole coins with separators, unit on its own line on phones: fits a 375 px card. */}
              {data.activeStakeZec != null ? Math.round(data.activeStakeZec).toLocaleString('en-US') : '—'}
              <span className="text-caption font-medium text-muted block sm:inline sm:ml-1">{CURRENCY}</span>
            </span>
            <span className="text-caption font-mono text-muted block">{Math.round(data.totalStakeZec).toLocaleString('en-US')} delegated in total</span>
          </div>
          <div className="card p-4 text-center min-w-0">
            <span className="text-caption font-mono text-muted uppercase tracking-wider block mb-1">Finalized</span>
            <span className="text-xl sm:text-2xl font-mono font-semibold text-primary tabular-nums whitespace-nowrap">{data.finalizedHeight.toLocaleString()}</span>
          </div>
          <div className="card p-4 text-center min-w-0">
            <span className="text-caption font-mono text-muted uppercase tracking-wider block mb-1">PoW Tip</span>
            <span className="text-xl sm:text-2xl font-mono font-semibold text-primary tabular-nums whitespace-nowrap">{data.tipHeight.toLocaleString()}</span>
          </div>
        </div>
      )}

      {data?.liveness?.available === true && observationCurrent ? (
        <div className="card p-4 mb-8">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-mono text-muted uppercase tracking-wider">Finalizer Observations</h3>
            <span className="text-caption font-mono text-muted">
              TFC height {data.liveness.bftHeight?.toLocaleString()} &middot; round {data.liveness.bftRound}
              {observedAt ? <> &middot; <time dateTime={observedAt} title={observedAt}>{new Date(observedAt).toLocaleTimeString()}</time></> : null}
            </span>
          </div>

          {data.liveness.connectedPercent != null && (
            <>
              <div className="flex items-center gap-2 mb-1">
                <span className="text-caption font-mono text-muted uppercase w-24">Recent packets</span>
                <div className="flex-1 flex rounded-full overflow-hidden h-3 bg-cipher-border-alpha/30">
                  <div
                    className="bg-cipher-gold transition-[width] duration-500"
                    style={{ width: `${data.liveness.connectedPercent}%` }}
                    title={`Packets observed within five minutes: ${data.liveness.connectedCount} voting finalizers (${data.liveness.connectedStakeZec?.toFixed(2)} ${CURRENCY})`}
                  />
                </div>
                <span className="text-caption font-mono text-cipher-gold w-24 text-right">
                  {data.liveness.connectedCount} ({data.liveness.connectedPercent}%)
                </span>
              </div>
            </>
          )}

          {data.liveness.onlinePercent != null ? <div className="flex items-center gap-2 mb-2">
            <span className="text-caption font-mono text-muted uppercase w-24">Votes this height</span>
            <div className="flex-1 flex rounded-full overflow-hidden h-3 bg-cipher-border-alpha/30">
              <div
                className="bg-cipher-green transition-[width] duration-500"
                style={{ width: `${data.liveness.onlinePercent}%` }}
                title={`Vote observed: ${data.liveness.onlineCount} voting finalizers (${data.liveness.onlineStakeZec?.toFixed(2)} ${CURRENCY})`}
              />
            </div>
            <span className="text-caption font-mono text-cipher-green w-24 text-right">
              {data.liveness.onlineCount} ({data.liveness.onlinePercent}%)
            </span>
          </div> : <p className="text-caption font-mono text-muted mb-2">Vote share is unavailable without a positive voting-stake total.</p>}

          <p className="text-caption font-mono text-muted">
            Observed by this node. Percentages use stake in the {data.finalizerCount}-member voting roster.
            A missing vote does not mean a finalizer is offline.
          </p>
        </div>
      ) : data ? (
        <div className="card p-4 mb-8 text-sm text-muted" role="status">
          Recent finalizer observations are unavailable. Vote and packet totals require a current matching voting roster.
        </div>
      ) : null}

      {loading ? (
        <div className="card p-0 overflow-x-auto no-scrollbar">
          <table className="w-full">
            <thead>
              <tr>
                <th className={`${TH} text-left hidden sm:table-cell`}>Rank</th>
                <th className={`${TH} text-left`}>Finalizer</th>
                <th className={`${TH} text-right`}>Stake</th>
                <th className={`${TH} text-right`}>Share</th>
              </tr>
            </thead>
            <tbody>
              {[1, 2, 3, 4, 5].map((i) => (
                <tr key={i} className="animate-pulse">
                  <td className="px-2 sm:px-4 py-4 border-b border-cipher-border hidden sm:table-cell"><div className="h-4 w-8 skeleton-bg rounded" /></td>
                  <td className="px-2 sm:px-4 py-4 border-b border-cipher-border"><div className="h-4 w-28 sm:w-48 skeleton-bg rounded" /></td>
                  <td className="px-2 sm:px-4 py-4 border-b border-cipher-border"><div className="h-4 w-16 sm:w-20 skeleton-bg rounded ml-auto" /></td>
                  <td className="px-2 sm:px-4 py-4 border-b border-cipher-border"><div className="h-4 w-12 skeleton-bg rounded ml-auto" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : error ? (
        <div className="card p-8 text-center">
          <p className="text-sm text-muted font-mono">Crosslink RPC unavailable</p>
          <p className="text-xs text-muted mt-2">{error}</p>
        </div>
      ) : data && data.roster.length > 0 ? (() => {
        const addresses = finalizerAddressMap(data.roster);
        const ranked = data.roster.map((member, index) => ({ member, rank: index + 1 }));
        const visible = filter
          ? ranked.filter(({ member }) => {
              const raw = member.identity.toLowerCase();
              const display = displayPubkey(raw).toLowerCase();
              const labelName = getFinalizerLabel(member.identity)?.name.toLowerCase() ?? '';
              const address = addresses.get(raw)?.toLowerCase() ?? '';
              return raw.includes(filter) || display.includes(filter) || labelName.includes(filter) || (!!address && address.includes(filter));
            })
          : ranked;
        const votingMembers = data.roster.filter((member) => member.votingEligible !== false);
        const candidateCount = data.roster.length - votingMembers.length;
        // Shares of the voting roster use voting stake; candidates have no voting power.
        const votingStake = data.activeStakeZec != null && data.activeStakeZec > 0
          ? data.activeStakeZec
          : votingMembers.reduce((sum, member) => sum + (member.stake_zec || 0), 0);
        const observationsCurrent = data.liveness?.available === true && observationCurrent;
        const tableProps = { addresses, participation, observationsCurrent, filter };

        return (
          <>
            <div className="mb-6">
              <div className="relative">
                <input
                  type="text"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value.toLowerCase().trim())}
                  placeholder="Filter by name, public key or zfinv1 address"
                  aria-label="Filter finalizers"
                  className="w-full bg-cipher-bg border border-cipher-border rounded-md px-3 py-2.5 pl-9 text-sm font-mono text-primary placeholder:text-muted focus:outline-none focus:border-cipher-gold/60 transition-colors"
                />
                <svg
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden="true"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.2-5.2M10 18a8 8 0 100-16 8 8 0 000 16z" />
                </svg>
                {filter && (
                  <button
                    onClick={() => setFilter('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-primary text-xs font-mono"
                  >
                    clear
                  </button>
                )}
              </div>
            </div>

            <SectionHeader
              label="VOTING_FINALIZERS"
              actions={<span className="text-caption font-mono text-muted">{votingMembers.length} voting · share of voting stake</span>}
            />
            <RosterTable
              {...tableProps}
              rows={visible.filter(({ member }) => member.votingEligible !== false)}
              shareBase={votingStake}
              shareHeader="Share of voting stake"
              votingRoster
            />

            {candidateCount > 0 && (
              <div className="mt-8">
                <SectionHeader
                  label="CANDIDATES"
                  actions={<span className="text-caption font-mono text-muted">{candidateCount} outside the voting roster · share of all delegated stake</span>}
                />
                <RosterTable
                  {...tableProps}
                  rows={visible.filter(({ member }) => member.votingEligible === false)}
                  shareBase={data.totalStakeZec}
                  shareHeader="Share of delegated"
                  votingRoster={false}
                />
              </div>
            )}

            {/* Voting Power Distribution: voting roster only, each segment in its legend colour. */}
            <div className="card p-4 mt-8">
              <h3 className="text-xs font-mono font-semibold text-muted uppercase tracking-wider mb-3">
                Voting Power Distribution
              </h3>
              <div className="flex rounded-full overflow-hidden h-3 bg-cipher-border-alpha/30">
                {votingMembers.map((member) => {
                  const share = votingStake > 0 ? (member.stake_zec || 0) / votingStake * 100 : 0;
                  const label = getFinalizerLabel(member.identity);
                  const display = displayPubkey(member.identity);
                  const name = label?.name ?? (display.length > 19 ? `${display.slice(0, 10)}...${display.slice(-6)}` : display);
                  return (
                    <div
                      key={member.identity}
                      className="transition-[width] duration-300 border-r border-cipher-bg last:border-r-0"
                      style={{ ...finalizerAvatarStyle(display), width: `${share}%` }}
                      title={`${name} — ${share.toFixed(1)}% of voting stake`}
                    />
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-2 mt-3">
                {votingMembers.map((member) => {
                  const share = votingStake > 0 ? (member.stake_zec || 0) / votingStake * 100 : 0;
                  const label = getFinalizerLabel(member.identity);
                  const display = displayPubkey(member.identity);
                  return (
                    <div key={member.identity} className="flex items-center gap-1.5">
                      <div
                        className="w-2 h-2 rounded-sm shrink-0"
                        style={finalizerAvatarStyle(display)}
                      />
                      <span className="text-caption font-mono text-muted">
                        {label?.name ?? `${display.slice(0, 8)}...`} ({share.toFixed(1)}%)
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="mt-3 text-caption text-muted">
                Shares of the {votingMembers.length}-member voting roster&apos;s stake. Candidates outside the roster do not vote.
              </p>
            </div>
          </>
        );
      })() : (
        <div className="card p-8 text-center">
          <p className="text-sm text-muted font-mono">No active finalizers</p>
        </div>
      )}
    </div>
  );
}

type RankedMember = { member: RosterMember; rank: number };

function signingColors(pct: number) {
  if (pct >= 95) return { bar: 'bg-cipher-green', text: 'text-cipher-green' };
  if (pct >= 70) return { bar: 'bg-brand-gold', text: 'text-cipher-gold' };
  if (pct >= 30) return { bar: 'bg-cipher-orange', text: 'text-cipher-orange' };
  return { bar: 'bg-danger', text: 'text-danger' };
}

function ObservationDot({ member, votingRoster, observationsCurrent }: {
  member: RosterMember;
  votingRoster: boolean;
  observationsCurrent: boolean;
}) {
  if (!votingRoster || member.votingEligible === false) {
    return <span className="inline-block w-2.5 h-2.5 rounded-full bg-cipher-border-alpha/40" title="Delegated candidate outside the current voting roster" />;
  }
  if (!observationsCurrent) {
    return <span className="inline-block w-2.5 h-2.5 rounded-full bg-cipher-border-alpha/40" title="Recent finalizer observations unavailable" />;
  }
  const lastConn = member.last_connected_utc;
  const ago = lastConn ? Math.max(0, Math.floor(Date.now() / 1000) - lastConn) : null;
  const agoText = ago != null
    ? ago < 60 ? `${ago}s ago` : ago < 3600 ? `${Math.floor(ago / 60)}m ago` : `${Math.floor(ago / 3600)}h ago`
    : '';
  if (member.connected) {
    return (
      <span
        className="inline-block w-2.5 h-2.5 rounded-full bg-cipher-gold"
        title={`Packet observed ${agoText}${member.voted ? '; vote observed at this height' : ''}`}
      />
    );
  }
  if (member.voted === true) {
    return (
      <span
        className="inline-block w-2.5 h-2.5 rounded-full bg-cipher-green"
        title={`Vote observed at this height${agoText ? `; last packet ${agoText}` : ''}`}
      />
    );
  }
  if (member.voted === false) {
    return (
      <span
        className="inline-block w-2.5 h-2.5 rounded-full bg-cipher-border-alpha/40"
        title={`No vote observed at this TFC height${agoText ? `; last packet ${agoText}` : ''}`}
      />
    );
  }
  return <span className="inline-block w-2.5 h-2.5 rounded-full bg-cipher-border-alpha/40" title="Unknown" />;
}

// Below sm the table drops rank, share and the avatar, and tightens padding, so
// it fits a 375 px screen without sideways scrolling. Share moves under stake.
const TH = 'px-2 sm:px-4 py-3 text-caption font-semibold uppercase tracking-wider text-muted border-b border-cipher-border';
const TD = 'px-2 sm:px-4 h-[60px] border-b border-cipher-border';

function RosterTable({ rows, shareBase, shareHeader, votingRoster, addresses, participation, observationsCurrent, filter }: {
  rows: RankedMember[];
  shareBase: number;
  shareHeader: string;
  votingRoster: boolean;
  addresses: Map<string, string>;
  participation: Record<string, number>;
  observationsCurrent: boolean;
  filter: string;
}) {
  return (
    <div className="card p-0 overflow-x-auto no-scrollbar">
      <table className="w-full">
        <thead>
          <tr>
            <th className={`${TH} text-left w-16 hidden sm:table-cell`}>Rank</th>
            <th className="px-1 sm:px-2 py-3 text-center text-caption font-semibold uppercase tracking-wider text-muted border-b border-cipher-border w-6 sm:w-10" title="Local node observations: gold = recent packet, green = vote at this TFC height; gray = no observation or outside the voting roster">
              <span className="sr-only sm:not-sr-only">Status</span>
            </th>
            <th className={`${TH} text-left`}>Finalizer</th>
            <th className={`${TH} text-left hidden md:table-cell`} title="zfinv1 finalizer address: the address to stake to. Known only for members the node reports one for.">Address</th>
            <th className={`${TH} text-right`}>Stake<span className="hidden sm:inline"> ({CURRENCY})</span></th>
            <th className={`${TH} text-right w-28 hidden sm:table-cell`}>{shareHeader}</th>
            <th className={`${TH} text-right sm:w-28`} title="TFC signing over the last 500 blocks">
              <span className="sm:hidden">Signed</span><span className="hidden sm:inline">Voting (500)</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-4 py-8 text-center text-sm text-muted font-mono border-b border-cipher-border">
                {filter ? <>No finalizer matches &ldquo;{filter}&rdquo;</> : 'None'}
              </td>
            </tr>
          ) : rows.map(({ member, rank }) => {
            const share = shareBase > 0 ? ((member.stake_zec || 0) / shareBase * 100) : 0;
            const display = displayPubkey(member.identity);
            const label = getFinalizerLabel(member.identity);
            const address = addresses.get(member.identity.toLowerCase()) ?? null;
            const pct = participation[member.identity.toLowerCase()];
            return (
              <tr key={member.identity} className="group transition-colors duration-100 hover:bg-cipher-hover">
                <td className={`${TD} hidden sm:table-cell`}>
                  <span className="font-mono text-sm text-muted">#{rank}</span>
                </td>
                <td className="px-1 sm:px-2 h-[60px] border-b border-cipher-border text-center">
                  <ObservationDot member={member} votingRoster={votingRoster} observationsCurrent={observationsCurrent} />
                </td>
                <td className={TD}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="shrink-0 w-7 h-7 rounded-lg ring-1 ring-cipher-border hidden sm:block"
                      style={finalizerAvatarStyle(display)}
                      aria-hidden
                    />
                    <Link href={`/finalizer/${member.identity}`} className="min-w-0 max-w-[8rem] sm:max-w-none group/link" title={display}>
                      {label ? (
                        <>
                          <span className="block truncate text-sm font-semibold text-primary group-hover/link:text-primary transition-colors">
                            {label.name}
                          </span>
                          <HashLink value={display} lead={10} tail={6} responsive copy={false} linkClassName="text-caption font-mono text-muted leading-tight" />
                        </>
                      ) : (
                        <HashLink value={display} lead={10} tail={6} responsive copy={false} linkClassName="text-sm font-mono text-primary group-hover/link:text-primary transition-colors" />
                      )}
                    </Link>
                    <CopyButton
                      text={display}
                      label="public key"
                      size="xs"
                      className="hidden sm:block opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
                    />
                  </div>
                </td>
                <td className={`${TD} hidden md:table-cell`}>
                  {address
                    ? <FinalizerAddress address={address} lead={10} tail={4} />
                    : <span className="font-mono text-xs text-muted" title="The node reports zfinv1 addresses only for current roster members">—</span>}
                </td>
                <td className={`${TD} text-right`}>
                  <span className="block font-mono text-sm text-primary">{(member.stake_zec || 0).toFixed(4)}</span>
                  <span className="block sm:hidden font-mono text-caption text-muted">{share.toFixed(1)}%</span>
                </td>
                <td className={`${TD} text-right hidden sm:table-cell`}>
                  <div className="flex items-center justify-end gap-2">
                    <div className="w-12 h-1.5 rounded-full bg-cipher-border-alpha/50 overflow-hidden hidden sm:block">
                      <div className="h-full rounded-full bg-brand-gold" style={{ width: `${Math.min(share, 100)}%` }} />
                    </div>
                    <span className="font-mono text-xs text-muted w-12 text-right">{share.toFixed(1)}%</span>
                  </div>
                </td>
                <td className={`${TD} text-right`}>
                  {pct === undefined ? (
                    <span className="font-mono text-xs text-muted">—</span>
                  ) : (
                    <div className="flex items-center justify-end gap-2">
                      <div className="w-16 h-1.5 rounded-full bg-cipher-border-alpha/50 overflow-hidden hidden sm:block">
                        <div className={`h-full rounded-full ${signingColors(pct).bar}`} style={{ width: `${Math.min(pct, 100)}%` }} />
                      </div>
                      <span className={`font-mono text-xs ${signingColors(pct).text} sm:w-10 text-right`}>{pct.toFixed(0)}%</span>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
