'use client';

import { useState } from 'react';
import { type DayRange, isUtcDay, rangeDays } from '@/lib/use-url-period';

const inputClass = 'rounded-md border border-cipher-border bg-cipher-surface px-3 py-1.5 text-xs text-primary';

interface DayRangeFormProps {
  value: DayRange | null;
  onApply: (range: DayRange) => void;
  /** Earliest and latest selectable UTC days, inclusive. */
  min: string;
  max: string;
  maxDays: number;
  /** Shown under the inputs, e.g. "Complete UTC days only". */
  note?: string;
  label?: string;
}

/** Custom chart window: two UTC dates, applied together. */
export function DayRangeForm({ value, onApply, min, max, maxDays, note, label = 'Custom date range' }: DayRangeFormProps) {
  const [from, setFrom] = useState(value?.from ?? '');
  const [to, setTo] = useState(value?.to ?? max);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="mb-4 flex flex-wrap items-end justify-end gap-3"
      aria-label={label}
      data-html2canvas-ignore="true"
      onSubmit={(event) => {
        event.preventDefault();
        if (!isUtcDay(from) || !isUtcDay(to)) return setError('Choose both dates.');
        if (from > to) return setError('The start date must not be after the end date.');
        if (from < min || to > max) return setError(`Choose dates from ${min} to ${max}.`);
        if (rangeDays({ from, to }) > maxDays) return setError(`Choose at most ${maxDays.toLocaleString('en-US')} days.`);
        setError(null);
        onApply({ from, to });
      }}
    >
      <label className="flex flex-col gap-1 text-caption font-mono text-muted">
        FROM (UTC)
        <input type="date" name="from" required min={min} max={to || max} value={from}
          onChange={(event) => setFrom(event.target.value)} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-caption font-mono text-muted">
        THROUGH (UTC)
        <input type="date" name="to" required min={from || min} max={max} value={to}
          onChange={(event) => setTo(event.target.value)} className={inputClass} />
      </label>
      <button type="submit" className="filter-btn filter-btn-active rounded-md px-3 py-1.5 text-xs">Apply</button>
      {(error || note) && (
        <p className={`basis-full text-right text-caption ${error ? 'text-warning' : 'text-muted'}`} role={error ? 'alert' : undefined}>
          {error ?? note}
        </p>
      )}
    </form>
  );
}
