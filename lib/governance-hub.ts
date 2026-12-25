import { STATE_LABELS, isGrantsRound, type Catalog, type Vote } from './governance';
import { grantParts, type GrantPart } from './grant-parts';
import { GRANT_ROUNDS, type GrantRound } from './grant-rounds';
import type { MinerPoll } from './miner-poll';
import type { MinerTally } from './miner-poll-data';

/** One meaning per tone, shared by the hub and every vote page. */
export type VoteTone = 'open' | 'upcoming' | 'counting' | 'closed' | 'problem';
export type HubSection = 'open' | 'upcoming' | 'past' | 'unknown';

export type HubRow = {
  key: string;
  href: string;
  title: string;
  tone: VoteTone;
  /** The one date line, e.g. "Closes 29 Dec 2026". */
  when?: string;
  /** Exact block range behind an estimated date. */
  blocks?: string;
  timeLeft?: string;
  /** Only for a state the reader must notice. */
  badge?: string;
  /** Separate ballots of one grants round. */
  parts?: { key: string; href: string; label: string; detail: string; when?: string; badge?: string }[];
  endsAt: number;
};

const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} left`;

export function hubTimeLeft(endsAt: number, now: number): string | undefined {
  const minutes = Math.floor((endsAt - now) / 60_000);
  if (minutes < 0) return undefined;
  if (minutes >= 1440) return plural(Math.floor(minutes / 1440), 'day');
  return minutes >= 60 ? plural(Math.floor(minutes / 60), 'hour') : 'Less than an hour left';
}

type Placement = { section: HubSection; tone: VoteTone; when?: string; badge?: string };

function placeVote(vote: Vote): Placement {
  const date = day(vote.round.vote_end_time * 1000);
  switch (vote.state) {
    case 'active': return { section: 'open', tone: 'open', when: `Closes ${date}` };
    case 'upcoming': return { section: 'upcoming', tone: 'upcoming', when: STATE_LABELS.upcoming };
    // The chain has confirmed counting only at status 2; before that just the deadline has passed.
    case 'tallying': return { section: 'past', tone: 'counting', when: `Closed ${date}`, badge: vote.round.status === 2 ? STATE_LABELS.tallying : 'Voting deadline passed' };
    case 'results': return { section: 'past', tone: 'closed', when: `Closed ${date}` };
    case 'failed': return { section: 'past', tone: 'problem', when: `Closed ${date}`, badge: STATE_LABELS.failed };
    default: return vote.round.status === 3
      ? { section: 'past', tone: 'problem', when: `Closed ${date}`, badge: STATE_LABELS.unavailable }
      : { section: 'unknown', tone: 'problem', when: `Voting deadline ${date}`, badge: 'Status unavailable' };
  }
}

/** Phase comes only from the chain count; the dates are the organizer's estimates. */
function placePoll(poll: MinerPoll, tally: MinerTally | null): Placement {
  const start = day(Date.parse(poll.estimatedStart)), end = day(Date.parse(poll.estimatedEnd));
  switch (tally?.state) {
    case 'upcoming': return { section: 'upcoming', tone: 'upcoming', when: `Opens around ${start}` };
    case 'open': return { section: 'open', tone: 'open', when: `Closes around ${end}` };
    case 'confirming': return { section: 'past', tone: 'counting', when: `Closed around ${end}`, badge: 'Awaiting confirmations' };
    case 'final': return { section: 'past', tone: 'closed', when: `Closed around ${end}` };
    default: return { section: 'unknown', tone: 'problem', when: `Planned for ${start} to ${end}`, badge: 'Status unavailable' };
  }
}

const same = <T,>(values: T[]) => values.every(v => v === values[0]);

/** Several ballots of one round in the same section become one row; a lone part names its round. */
function roundRows(round: GrantRound, parts: GrantPart[], placed: Map<string, Placement>, now: number): [HubSection, HubRow][] {
  const sections = [...new Set(parts.map(p => placed.get(p.id)!.section))];
  return sections.map(section => {
    const group = parts.filter(p => placed.get(p.id)!.section === section);
    const states = group.map(p => placed.get(p.id)!);
    const endsAt = section === 'open' ? Math.min(...group.map(p => p.endsAt)) : Math.max(...group.map(p => p.endsAt));
    if (group.length === 1) {
      const [part] = group;
      return [section, { key: part.id, href: part.href, title: `${round.title}, ${part.label}`, ...states[0], endsAt, timeLeft: section === 'open' ? hubTimeLeft(endsAt, now) : undefined }];
    }
    // Parts have their own deadlines and states: the round speaks for them only when they agree.
    const oneDate = same(states.map(s => s.when)), oneState = same(states.map(s => s.badge));
    return [section, {
      key: `${round.slug}:${section}`, href: `/governance/${round.slug}`, title: round.title, endsAt,
      tone: states.find(s => s.tone === 'problem')?.tone ?? states.find(s => s.tone === 'counting')?.tone ?? states[0].tone,
      when: oneDate ? states[0].when : undefined,
      badge: oneState ? states[0].badge : undefined,
      timeLeft: oneDate && section === 'open' ? hubTimeLeft(endsAt, now) : undefined,
      parts: group.map((p, i) => ({ key: p.id, href: p.href, label: p.label, detail: p.categories.join(', '), when: oneDate ? undefined : states[i].when, badge: oneState ? undefined : states[i].badge })),
    }];
  });
}

export function buildHub(catalog: Catalog, polls: readonly { poll: MinerPoll; tally: MinerTally | null }[], now: number): Record<HubSection, HubRow[]> {
  const hub: Record<HubSection, HubRow[]> = { open: [], upcoming: [], past: [], unknown: [] };
  const placed = new Map(catalog.votes.map(vote => [vote.id, placeVote(vote)]));
  const grouped = new Set<string>();
  for (const round of GRANT_ROUNDS) {
    const parts = grantParts(catalog.votes, round);
    for (const vote of parts.length ? catalog.votes.filter(v => isGrantsRound(v.round, round)) : []) grouped.add(vote.id);
    for (const [section, row] of roundRows(round, parts, placed, now)) hub[section].push(row);
  }
  for (const vote of catalog.votes) {
    if (grouped.has(vote.id)) continue;
    const { section, ...state } = placed.get(vote.id)!;
    const endsAt = vote.round.vote_end_time * 1000;
    hub[section].push({ key: vote.id, href: vote.href, title: vote.title, ...state, endsAt, timeLeft: section === 'open' ? hubTimeLeft(endsAt, now) : undefined });
  }
  for (const { poll, tally } of polls) {
    const { section, ...state } = placePoll(poll, tally);
    hub[section].push({ key: poll.electionId, href: poll.path, title: poll.title, ...state, endsAt: Date.parse(poll.estimatedEnd),
      blocks: `Blocks ${poll.startHeight.toLocaleString('en-US')} to ${poll.endHeight.toLocaleString('en-US')}. Dates are estimates.` });
  }
  const pending = (row: HubRow) => Number(row.tone === 'counting');
  hub.open.sort((a, b) => a.endsAt - b.endsAt);
  hub.upcoming.sort((a, b) => a.endsAt - b.endsAt);
  hub.past.sort((a, b) => pending(b) - pending(a) || b.endsAt - a.endsAt);
  return hub;
}
