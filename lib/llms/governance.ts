import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { getGovernanceDirectory } from '@/lib/governance-data';
import { GOVERNANCE_API, grantRoundOf, roundHref, type Round } from '@/lib/governance';
import { governanceFailureDetails } from '@/lib/governance-upstream';
import { GRANT_ROUNDS, grantRoundBySlug } from '@/lib/grant-rounds';
import { NU7_1_ROUND_ID } from '@/lib/nu7-1-poll';
import { createRefreshCache } from '@/lib/refresh-cache';
import type { LlmsDoc } from './docs';
import { isBallotPath, markdownPathFor } from './paths';

export interface Ballot {
  href: string;
  snapshotHeight: number;
  proposalCount: number;
  grantSlug?: string;
}

// Immutable registration facts checked against the trusted voting directory
// (https://prod.vote-chain-primary.valargroup.org/shielded-vote/v1/rounds)
// and the corresponding mainnet ballot pages on 2026-12-27. Each build worker
// must see the same set, even offline. No vote status or totals are frozen.
export const reviewedBallots: readonly (Ballot & { title: string })[] = [
  {
    href: '/governance/58b1da994f3d3cf5f45db33e289aac9692191340408eddb15c6dc6710275c104',
    title: 'Temporarily Disable Sapling Withdrawals', snapshotHeight: 3685010, proposalCount: 1,
  },
  {
    href: '/governance/42e8b4755c261f22c627c10aa3271c6f6553b8af8f939dbbd6d330dc22fb7b2a',
    title: 'Q4 2026 Coinholder-Directed Retroactive Grant Program (CDRGP), Part 1 of 2',
    snapshotHeight: 3685010, proposalCount: 23, grantSlug: 'retroactive-grants-q4-2026',
  },
  {
    href: '/governance/079e624335f7f3f79f9ca7cff80453cbd93a8a3b19286bbd6cf7963db708af0f',
    title: 'Q4 2026 Coinholder-Directed Retroactive Grant Program (CDRGP), Part 2 of 2',
    snapshotHeight: 3685010, proposalCount: 32, grantSlug: 'retroactive-grants-q4-2026',
  },
  {
    href: '/governance/095338dee37c7d27148ce3334d0b7500796a59a2a54ddf9822d382529be4c311',
    title: 'Post-Quantum Signatures and Shielded Pool Changes', snapshotHeight: 3643110, proposalCount: 3,
  },
  {
    href: `/governance/${NU7_1_ROUND_ID}`,
    title: 'NU7.1 Poll', snapshotHeight: 3578540, proposalCount: 5,
  },
  {
    href: '/governance/2cba66eb16c7581a1692cb0b033785da0131059f645a0d2fb4dc2a5131505e01',
    title: 'Coinholder Retroactive Grants Q3',
    snapshotHeight: 3485940, proposalCount: 37, grantSlug: 'retroactive-grants-q3-2026',
  },
];

// Chain-supplied titles, descriptions, URLs and proposal text are untrusted.
// Only carry the canonical ID, numeric facts and a locally matched grant slug.
export function ballotFromRound(round: Round): Ballot {
  return {
    href: roundHref(round), grantSlug: grantRoundOf(round)?.slug,
    snapshotHeight: round.snapshot_height, proposalCount: round.proposals.length,
  };
}

const grantPaths = new Set(GRANT_ROUNDS.filter(grant => !grant.splitBallots).map(grant => `/governance/${grant.slug}`));

export function needsBallotDirectory(path: string): boolean {
  return isBallotPath(path) || grantPaths.has(path);
}

// Coalesce misses and back off after a failed refresh. All paths share one key.
const loadRounds = createRefreshCache<string, Ballot[] | null>({
  load: async () => (await getGovernanceDirectory()).rounds.map(ballotFromRound),
  maxAgeMs: 60_000,
  retryAfterMs: 30_000,
  fallback: (_, error) => {
    console.warn('[llms] Voting directory unavailable', governanceFailureDetails(error));
    return null;
  },
});

export async function getLlmsRounds(): Promise<readonly Ballot[] | null> {
  if (process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD) return reviewedBallots;
  return loadRounds('mainnet');
}

export function ballotDocs(rounds: readonly Ballot[], site: string): LlmsDoc[] {
  return rounds.flatMap(round => {
    const path = round.href;
    if (!isBallotPath(path)) return []; // NU7 already has its own canonical guide.
    const id = path.slice('/governance/'.length);
    const title = reviewedBallots.find(ballot => ballot.href === path)?.title ?? `Zcash coinholder ballot ${id.slice(0, 12)}`;
    const count = round.proposalCount;
    const height = round.snapshotHeight;
    const description = `Coinholder vote with ${count} ${count === 1 ? 'proposal' : 'proposals'} at snapshot block ${height}.`;
    const grant = round.grantSlug && grantRoundBySlug(round.grantSlug);
    const markdown = [
      `# ${title}`, '', `> ${description}`, '', `Page: ${site}${path}`, '',
      `- Voting round: \`${id}\``,
      `- Eligibility snapshot: [block ${height}](${site}/block/${height})`,
      ...(grant ? [`- [${grant.quarter} grant program](${grant.source})`] : []),
      '', 'The snapshot determines voting eligibility. The ballot page shows the voting status and any verified results. A missing tally does not establish a zero vote count.',
      '', '## Sources', '',
      `- [Ballot and verification details](${site}${path}#verify)`,
      `- [Voting chain summary](${GOVERNANCE_API}/vote-summary/${id})`, '',
    ].join('\n');
    return [{ path, markdownPath: markdownPathFor(path), section: 'Governance' as const, title, description, markdown }];
  });
}
