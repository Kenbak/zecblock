/**
 * NU7.1 advisory poll: one ballot of five questions put to several groups.
 *
 * Coinholders are read live from the voting chain and miners from ZecBlock's
 * own coinbase count. Community panels vote off chain; their final tallies are
 * pinned here, each checked against its primary source on 1 Dec 2026:
 * - ZCAP: the Zcash Foundation's results post (SIV election).
 * - Engineering Caucus, ZecHub, Zcash Brasil: Helios `/result` JSON.
 * - Zcash Español: a private Helios election; tally image in the organizers' post.
 *
 * Counts are always [support, oppose, abstain] in question order.
 */

export const NU7_1_ROUND_ID = '290ce255ee4c4d63457a55b3e72e07c579e44b6e578438a01c3eaad5c158991e';

export const NU7_1_SUMMARY =
  'Results of the NU7.1 advisory poll on Zcash Community Grants funding and 20-second blocks, from coinholders, community panels and miners side by side.';

export const NU7_1_RESULTS_TOPIC = 'https://forum.zcashcommunity.com/t/nu7-1-polling-results/59819';

export const NU7_1_QUESTIONS = [
  { short: 'Wind down ZCG', text: 'Do you support the Wind Down Zcash Community Grants proposal?' },
  { short: 'Future Dev & Legal Defense Fund', text: 'Do you support the Future Dev and Legal Defense Fund proposal?' },
  { short: 'Zcash Adoption Pool (ZAP)', text: 'Do you support the Zcash Adoption Pool (ZAP) proposal?' },
  { short: 'Keep ZCG as is', text: 'Do you support maintaining Zcash Community Grants’ existing funding and operations?' },
  { short: '20-second blocks', text: 'Assuming it can be done safely in a network upgrade, do you support reducing Zcash’s target block time from 25 seconds to 20 seconds?' },
] as const;

export type Counts = readonly [support: number, oppose: number, abstain: number];

export type Panel = {
  key: string;
  name: string;
  method: string;
  source: { label: string; href: string };
  /** Eligible voters, only where the organizer published it. */
  eligible?: number;
  counts: readonly [Counts, Counts, Counts, Counts, Counts];
};

export const NU7_1_PANELS: readonly Panel[] = [
  {
    key: 'zcap', name: 'ZCAP', method: 'SIV · Zcash Foundation', eligible: 202,
    source: { label: 'Zcash Foundation post', href: `${NU7_1_RESULTS_TOPIC}/6` },
    counts: [[29, 107, 9], [79, 51, 16], [65, 61, 19], [87, 45, 14], [105, 17, 23]],
  },
  {
    key: 'caucus', name: 'Engineering Caucus', method: 'Helios',
    source: { label: 'Helios election', href: 'https://vote.heliosvoting.org/helios/elections/ada93733-ac84-4add-b6d7-cee7bc6109a5/view' },
    counts: [[16, 25, 4], [28, 12, 5], [23, 15, 7], [20, 18, 7], [30, 7, 8]],
  },
  {
    key: 'zechub', name: 'ZecHub', method: 'Helios',
    source: { label: 'Helios election', href: 'https://vote.heliosvoting.org/helios/elections/c197ce1b-f97a-4a88-a6b5-6eb9914d7b4c/view' },
    counts: [[2, 21, 0], [11, 11, 1], [15, 4, 4], [20, 2, 1], [16, 5, 2]],
  },
  {
    key: 'brasil', name: 'Zcash Brasil', method: 'Helios',
    source: { label: 'Helios election', href: 'https://vote.heliosvoting.org/helios/elections/b2b63125-8cee-4f9c-bab5-dd8d5de0d030/view' },
    counts: [[4, 12, 2], [12, 5, 1], [10, 8, 0], [12, 2, 4], [16, 2, 0]],
  },
  {
    key: 'espanol', name: 'Zcash Español', method: 'Private Helios · organizers’ post',
    source: { label: 'Organizers’ post', href: `${NU7_1_RESULTS_TOPIC}/10` },
    counts: [[1, 15, 0], [9, 6, 1], [9, 5, 2], [13, 1, 2], [13, 1, 2]],
  },
];

export type Answer = 'support' | 'oppose' | 'abstain';
export const ANSWERS: readonly Answer[] = ['support', 'oppose', 'abstain'];

/** Map coinholder option labels to answers; null when the ballot does not have exactly these three. */
export function answerCounts(options: readonly { label: string; total_value: number }[]): Counts | null {
  const find = (answer: Answer) => options.find(o => o.label.trim().toLowerCase() === answer)?.total_value;
  const [s, o, a] = ANSWERS.map(find);
  return options.length === 3 && s !== undefined && o !== undefined && a !== undefined ? [s, o, a] : null;
}

/** The answer with the most weight, or null for a tie or no answers. */
export function leadingAnswer(counts: Counts): Answer | null {
  const max = Math.max(...counts);
  if (max <= 0 || counts.filter(c => c === max).length > 1) return null;
  return ANSWERS[counts.indexOf(max)];
}
