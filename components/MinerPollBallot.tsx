import Link from 'next/link';
import { isInMinerPollWindow, type MinerPoll, type MinerPollAnswer, type MinerPollOption } from '@/lib/miner-poll';

const CHIP: Record<MinerPollOption['tone'], string> = {
  support: 'border-cipher-green/40 bg-cipher-green/10 text-cipher-green',
  partial: 'border-cipher-green/25 bg-cipher-green/5 text-cipher-green',
  oppose: 'border-danger/40 bg-danger/10 text-danger',
  abstain: 'border-cipher-border bg-glass-3 text-secondary',
};

/** One answer chip per question, in ballot order. A single question also names the answer. */
export function BallotChips({ answers, poll }: { answers: readonly MinerPollAnswer[]; poll: MinerPoll }) {
  const only = poll.questions.length === 1 && answers[0] !== '-' ? poll.options[Number(answers[0]) - 1] : null;
  return (
    <span className="inline-flex items-center gap-1" role="list" aria-label="Ballot answers">
      {answers.map((answer, i) => {
        const option = answer === '-' ? null : poll.options[Number(answer) - 1];
        return (
          <abbr
            key={i}
            role="listitem"
            title={`Q${i + 1} ${poll.questions[i].short}: ${option?.label ?? 'No answer'}`}
            className={`inline-flex h-5 w-5 items-center justify-center rounded border font-mono text-caption font-semibold no-underline ${option ? CHIP[option.tone] : 'border-dashed border-cipher-border text-muted'}`}
          >
            {option?.short ?? '–'}
          </abbr>
        );
      })}
      {only && <span className="whitespace-nowrap text-xs text-secondary">{only.label}</span>}
    </span>
  );
}

/** A coinbase ballot, labelled with whether this block's height counts in the poll. */
export function MinerPollBallotBadge({ answers, height, poll }: { answers: readonly MinerPollAnswer[]; height?: number | string | null; poll: MinerPoll }) {
  // v1 serialises heights as decimal strings.
  const h = height == null || height === '' ? NaN : Number(height);
  const note = !Number.isSafeInteger(h) ? null
    : isInMinerPollWindow(h, poll) ? 'counts'
      : h < poll.startHeight ? 'before voting opens' : 'after voting closed';
  return (
    <Link
      href={poll.path}
      prefetch={false}
      className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-brand-gold/25 bg-brand-gold/5 px-2 py-1 text-xs text-secondary transition-colors hover:border-brand-gold/50"
    >
      <span className="font-medium text-brand-gold">{poll.ballotLabel}</span>
      <BallotChips answers={answers} poll={poll} />
      {note && <span className="text-muted">{note}</span>}
    </Link>
  );
}
