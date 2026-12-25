/**
 * Miner sentiment polls, from the Zcash Foundation poll definitions and the
 * draft ZIP "Miner Sentiment Polling" (zcash/zips#1421, f0ef6117).
 * Heights are authoritative; times are the organizer's 25-second estimates.
 *
 * Keep the ballot parser in step with server/api/lib/miner-poll.js; the
 * miner-poll test runs both over the same vectors.
 */

export type MinerPollAnswer = '1' | '2' | '3' | '-';

/** `tone` follows the shared vote palette: green supports, red is an explicit no, grey abstains or defers. */
export type MinerPollOption = { short: string; label: string; text: string; tone: 'support' | 'partial' | 'oppose' | 'abstain' };

export type MinerPoll = {
  electionId: string;
  path: string;
  title: string;
  /** Names a ballot on a block page. */
  ballotLabel: string;
  startHeight: number;
  endHeight: number;
  estimatedStart: string;
  estimatedEnd: string;
  options: readonly MinerPollOption[];
  questions: readonly { short: string; text: string }[];
  links: { announcement: string; definition: string; zip: string; builder: string; officialTally: string; zcapPoll: string };
};

const SHARED_LINKS = {
  zip: 'https://github.com/zcash/zips/pull/1421',
  builder: 'https://upbqdn.github.io/miner-poll/',
  officialTally: 'https://miner-poll.zfnd.org/',
};

export const MINER_POLL: MinerPoll = {
  electionId: 'nu7-1',
  path: '/governance/nu7-1-miner-poll',
  title: 'NU7.1 Miner Sentiment Poll',
  ballotLabel: 'NU7.1 miner ballot',
  startHeight: 3_591_200,
  endHeight: 3_629_650,
  estimatedStart: '2026-11-20T00:00:00Z',
  estimatedEnd: '2026-12-01T02:59:00Z',
  options: [
    { short: 'S', label: 'Support', text: 'Support', tone: 'support' },
    { short: 'O', label: 'Oppose', text: 'Oppose', tone: 'oppose' },
    { short: 'A', label: 'Abstain', text: 'Abstain', tone: 'abstain' },
  ],
  // Verbatim from the ZCAP NU7.1 poll, in ballot order.
  questions: [
    { short: 'Wind down ZCG', text: 'Do you support the Wind Down Zcash Community Grants proposal?' },
    { short: 'Future Dev & Legal Defense Fund', text: 'Do you support the Future Dev and Legal Defense Fund proposal?' },
    { short: 'Zcash Adoption Pool (ZAP)', text: 'Do you support the Zcash Adoption Pool (ZAP) proposal?' },
    { short: 'Keep ZCG as is', text: 'Do you support maintaining Zcash Community Grants’ existing funding and operations?' },
    { short: '20-second blocks', text: 'Assuming it can be done safely in a network upgrade, do you support reducing Zcash’s target block time from 25 seconds to 20 seconds?' },
  ],
  links: {
    ...SHARED_LINKS,
    announcement: 'https://forum.zcashcommunity.com/t/miner-sentiment-poll-pilot-nu7-1/59465',
    definition: 'https://hackmd.io/@upbqdn/nu7-1-miner-poll',
    zcapPoll: 'https://forum.zcashcommunity.com/t/zcap-poll-now-open-nu7-1/59366',
  },
};

export const SAPLING_PAUSE_POLL: MinerPoll = {
  electionId: 'sapling-pause',
  path: '/governance/sapling-pause-miner-poll',
  title: 'Sapling Pause Miner Poll',
  ballotLabel: 'Sapling pause miner ballot',
  startHeight: 3_722_500,
  endHeight: 3_753_600,
  estimatedStart: '2026-12-27T23:57:00Z',
  estimatedEnd: '2027-01-05T23:55:00Z',
  // `text` and the question are verbatim from the poll definition, in ballot order.
  options: [
    { short: '1', label: 'Pause on January 12', text: 'Support: Schedule the pause for January 12th.', tone: 'support' },
    { short: '2', label: 'No fixed date', text: 'No fixed date. Pause Sapling only if there is demonstrable risk of an imminent threat. This could happen with little to no warning.', tone: 'partial' },
    { short: '3', label: 'No policy', text: 'Do not set any policy. The decision on when to turn off the pre-quantum Sapling protocol is deferred.', tone: 'abstain' },
  ],
  questions: [
    { short: 'Sapling pause', text: 'Do you support temporarily disabling withdrawals in the Sapling pool on January 12th, 2027, until the quantum recovery circuits are live?' },
  ],
  links: {
    ...SHARED_LINKS,
    announcement: 'https://forum.zcashcommunity.com/t/60513',
    definition: 'https://github.com/upbqdn/miner-poll/blob/main/sapling-pause.md',
    zcapPoll: 'https://forum.zcashcommunity.com/t/60477',
  },
};

/** Newest first. */
export const MINER_POLLS: readonly MinerPoll[] = [SAPLING_PAUSE_POLL, MINER_POLL];

export const minerPollBlocks = (poll: MinerPoll) => poll.endHeight - poll.startHeight + 1;

function isAnswerByte(byte: number): boolean {
  return byte === 0x2d || byte === 0x28 || byte === 0x29 // - ( )
    || (byte >= 0x31 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x5a);
}

function optionValue(byte: number): number {
  return byte <= 0x39 ? byte - 0x30 : byte - 0x41 + 10;
}

/** Validate one answer string for a poll of single-choice questions. */
function parseAnswers(bytes: Uint8Array, start: number, end: number, poll: MinerPoll): MinerPollAnswer[] | null {
  const answers: MinerPollAnswer[] = [];
  for (let i = start; i < end; i += 1) {
    const byte = bytes[i];
    // Parenthesised multi-selections are well-formed syntax but invalid for single-choice questions.
    if (byte === 0x28 || byte === 0x29) return null;
    if (byte === 0x2d) answers.push('-');
    else if (optionValue(byte) <= poll.options.length) answers.push(String.fromCharCode(byte) as MinerPollAnswer);
    else return null;
  }
  if (answers.length !== poll.questions.length || answers.every((answer) => answer === '-')) return null;
  return answers;
}

/**
 * First valid ballot for `poll` in coinbase Miner Data (script bytes after the height,
 * which is what coinbase_hex stores), searched as raw bytes. null when none.
 */
export function parseMinerPollBallot(hex: string | null | undefined, poll: MinerPoll): MinerPollAnswer[] | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const bytes = Uint8Array.from(hex.match(/../g)!, (byte) => parseInt(byte, 16));
  const prefix = Array.from(`zpoll:${poll.electionId}:`, (char) => char.charCodeAt(0));
  outer: for (let at = 0; at + prefix.length <= bytes.length; at += 1) {
    for (let k = 0; k < prefix.length; k += 1) if (bytes[at + k] !== prefix[k]) continue outer;
    const start = at + prefix.length;
    let end = start;
    while (end < bytes.length && isAnswerByte(bytes[end])) end += 1;
    const answers = parseAnswers(bytes, start, end, poll);
    if (answers) return answers;
  }
  return null;
}

export function isInMinerPollWindow(height: number | null | undefined, poll: MinerPoll): boolean {
  return typeof height === 'number' && height >= poll.startHeight && height <= poll.endHeight;
}
