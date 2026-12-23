import { grantBallotInfo } from './grant-ballot';
import { isGrantsRound, type Vote, type VoteState } from './governance';
import { GRANT_CATEGORIES, type GrantRound } from './grant-rounds';

/** One of several ballots an organizer registered for the same grants round. */
export type GrantPart = {
  id: string;
  href: string;
  label: string;
  state: VoteState;
  endsAt: number;
  snapshotHeight: number;
  categories: string[];
  requestedUsd: number | null;
  largest: { title: string; requestedUsd: number } | null;
  proposals: { title: string; applicant: string | null; github: number | null }[];
};

const partNumber = (title: string) => Number(/\bPart (\d+) of \d+\s*$/i.exec(title)?.[1] ?? NaN);

/**
 * The round's ballots, in part order. Membership comes from the official
 * discussion link (isGrantsRound); the title only supplies the part's label.
 * Empty for a round with a single ballot, or none. A round known to be split
 * lists whatever is registered, even if only one ballot could be read.
 */
export function grantParts(votes: readonly Vote[], round: GrantRound): GrantPart[] {
  const ballots = votes.filter(vote => isGrantsRound(vote.round, round));
  if (ballots.length < (round.splitBallots ? 1 : 2)) return [];
  return ballots
    .map(vote => ({ vote, n: partNumber(vote.title) }))
    .sort((a, b) => (a.n || Infinity) - (b.n || Infinity) || a.vote.id.localeCompare(b.vote.id))
    .map(({ vote, n }) => {
      const items = vote.round.proposals.map(p => grantBallotInfo(p, round.proposals));
      const priced = items.flatMap(i => i.requestedUsd === null ? [] : [{ title: i.title, requestedUsd: i.requestedUsd }]);
      return {
        id: vote.id,
        href: vote.href,
        label: n ? `Part ${n}` : vote.title,
        state: vote.state,
        endsAt: vote.round.vote_end_time * 1000,
        snapshotHeight: vote.round.snapshot_height,
        categories: [...new Set(items.flatMap(i => i.category ? [GRANT_CATEGORIES[i.category].short] : []))],
        // Partial data would understate the ballot, so show neither unless every amount is known.
        requestedUsd: priced.length === items.length ? priced.reduce((sum, i) => sum + i.requestedUsd, 0) : null,
        largest: priced.length && priced.length === items.length ? priced.reduce((max, i) => i.requestedUsd > max.requestedUsd ? i : max) : null,
        proposals: items.map(({ title, applicant, github }) => ({ title, applicant, github })),
      };
    });
}

export type SnapshotNotice = { label: string; height: number };

/**
 * Snapshot blocks to show before voting opens. One block stands for the round
 * only when several ballots are registered and all agree on it; otherwise each
 * ballot still preparing to open is listed with its own block.
 */
export function partSnapshots(parts: readonly GrantPart[]): SnapshotNotice[] {
  if (parts.length > 1 && parts.every(part => part.snapshotHeight === parts[0].snapshotHeight)) {
    return [{ label: 'This round', height: parts[0].snapshotHeight }];
  }
  return parts.filter(part => part.state === 'upcoming').map(({ label, snapshotHeight }) => ({ label, height: snapshotHeight }));
}
