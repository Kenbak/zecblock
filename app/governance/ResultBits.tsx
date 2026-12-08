/**
 * Shared look for every published vote: one color per answer kind, the same
 * stacked bar, legend and status line, so polls, grant rounds and the NU7
 * archive read as one system. Server-safe (no hooks).
 */

export type Kind = 'support' | 'oppose' | 'abstain' | 'other';

/** Classify an option label; ballot wording varies ("Support", "Yes.", "Accept", "Reject — …"). */
export function optionKind(label: string): Kind {
  const l = label.trim().toLowerCase();
  if (/^(support|yes|approve|accept|for)\b/.test(l)) return 'support';
  if (/^(oppose|no|reject|against)\b/.test(l)) return 'oppose';
  if (/^abstain/.test(l)) return 'abstain';
  return 'other';
}

export const KIND_LABEL: Record<Exclude<Kind, 'other'>, string> = { support: 'Support', oppose: 'Oppose', abstain: 'Abstain' };
export const KIND_TEXT: Record<Kind, string> = { support: 'text-cipher-green', oppose: 'text-danger', abstain: 'text-secondary', other: 'text-cipher-green' };
const KIND_BAR: Record<Exclude<Kind, 'other'>, string> = { support: 'bg-cipher-green', oppose: 'bg-danger', abstain: 'bg-glass-18' };
/**
 * Options without a yes/no meaning are ranked in the same green as support:
 * the leader in full, the rest fading. One palette on every vote page: green
 * leads or supports, red is an explicit no, grey abstains.
 */
const RANK_BAR = ['bg-cipher-green', 'bg-cipher-green/45', 'bg-cipher-green/25', 'bg-cipher-green/15'];

export type Slice = { key: string | number; label: string; value: number };

/** Bar class per slice, by meaning when the label has one, otherwise by rank. */
export function sliceTones(slices: readonly Slice[]): string[] {
  const ranked = slices.filter(s => optionKind(s.label) === 'other').map(s => s.key)
    .sort((a, b) => (slices.find(s => s.key === b)!.value - slices.find(s => s.key === a)!.value));
  return slices.map(s => {
    const kind = optionKind(s.label);
    return kind === 'other' ? RANK_BAR[Math.min(ranked.indexOf(s.key), RANK_BAR.length - 1)] : KIND_BAR[kind];
  });
}

/** A share rounded for display, never claiming 0% or 100% unless it is exact: 12 of 1.6M ZEC reads "<0.01%", not "0.00%". */
export const pct = (n: number, d: number, digits = 1) => {
  if (!(d > 0)) return '—';
  const shown = ((n / d) * 100).toFixed(digits);
  const step = 10 ** -digits;
  if (n > 0 && Number(shown) === 0) return `<${step.toFixed(digits)}%`;
  if (n < d && Number(shown) === 100) return `>${(100 - step).toFixed(digits)}%`;
  return `${shown}%`;
};

export function StackedBar({ slices, total, rest = 0, tall = false }: { slices: readonly Slice[]; total: number; rest?: number; tall?: boolean }) {
  const tones = sliceTones(slices);
  return <div className={`flex ${tall ? 'h-1.5' : 'h-1'} overflow-hidden rounded-full bg-glass-4`} aria-hidden="true">
    {slices.map((s, i) => s.value > 0 && <div key={s.key} className={tones[i]} style={{ width: `${(s.value / total) * 100}%` }} />)}
    {rest > 0 && <div className="bg-glass-6" style={{ width: `${(rest / total) * 100}%` }} />}
  </div>;
}

export function Legend({ noBallot = false, labels = KIND_LABEL }: { noBallot?: boolean; labels?: Record<Exclude<Kind, 'other'>, string> }) {
  return <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
    {(['support', 'oppose', 'abstain'] as const).map(k => <li key={k} className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${KIND_BAR[k]}`} />{labels[k]}</li>)}
    {noBallot && <li className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-glass-6" />No ballot</li>}
  </ul>;
}

/** The "›" that turns when a <details> row opens. Needs `group` on the details. */
export function Chevron() {
  return <span className="inline-block text-xs text-muted transition-transform group-open:rotate-90" aria-hidden="true">›</span>;
}

export const SUMMARY_RESET = 'cursor-pointer list-none [&::-webkit-details-marker]:hidden';
