'use client';
import { PeriodPillTags } from '@/components/ui/PeriodPillTags';

export const PERIODS = ['24h', '3d', '7d', '30d', '90d', '1y', 'all'] as const;
export type Period = typeof PERIODS[number];

/** `labels` renames a pill, e.g. '24h' → 'Today' where a chart counts from 00:00 UTC rather than a rolling day. */
export function PeriodSelector({ value, onChange, labels }: { value: Period; onChange: (p: Period) => void; labels?: Partial<Record<Period, string>> }) {
  return (
    <PeriodPillTags
      options={PERIODS.map(p => ({ key: p, label: labels?.[p] ?? p.toUpperCase() }))}
      value={value}
      onChange={onChange}
      className="flex-shrink-0"
    />
  );
}
