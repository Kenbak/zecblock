'use client';

import { useCallback, useEffect, useState } from 'react';

/** Inclusive UTC calendar days, YYYY-MM-DD. */
export type DayRange = { from: string; to: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export function isUtcDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export const utcToday = (offsetDays = 0) => new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);

export const rangeDays = ({ from, to }: DayRange) => (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;

/** A range written in the URL as `from..to`. */
export function parseRangeParam(value: string | null): DayRange | null {
  const [from, to, extra] = (value ?? '').split('..');
  if (extra !== undefined || !from || !to || !isUtcDay(from) || !isUtcDay(to) || from > to) return null;
  return { from, to };
}

/** "Nov 1 – Nov 30, 2026" (UTC). */
export function formatDayRange({ from, to }: DayRange): string {
  const fmt = (day: string, year: boolean) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC',
  });
  if (from === to) return fmt(from, true);
  return `${fmt(from, from.slice(0, 4) !== to.slice(0, 4))} – ${fmt(to, true)}`;
}

/**
 * A preset period or a custom UTC day range, mirrored in one URL query
 * parameter (`?flows=90d` or `?flows=2026-11-01..2026-11-30`) so any view can
 * be shared. Like useUrlState, the server renders the fallback and the URL is
 * applied after mount; the fallback is omitted from the URL.
 */
export function useUrlPeriod<T extends string>(key: string, fallback: T, presets: readonly T[]) {
  const [period, setPeriodState] = useState<T | 'custom'>(fallback);
  const [range, setRangeState] = useState<DayRange | null>(null);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get(key);
    if (requested === null) return;
    if ((presets as readonly string[]).includes(requested)) {
      setPeriodState(requested as T);
      return;
    }
    const parsed = parseRangeParam(requested);
    if (parsed) {
      setRangeState(parsed);
      setPeriodState('custom');
    }
    // Read once on mount; later changes come from the setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const write = useCallback((value: string | null) => {
    const params = new URLSearchParams(window.location.search);
    if (value === null) params.delete(key);
    else params.set(key, value);
    const search = params.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`,
    );
  }, [key]);

  const setPeriod = useCallback((next: T | 'custom') => {
    setPeriodState(next);
    if (next === 'custom') write(range ? `${range.from}..${range.to}` : null);
    else write(next === fallback ? null : next);
  }, [fallback, range, write]);

  const setRange = useCallback((next: DayRange) => {
    setRangeState(next);
    setPeriodState('custom');
    write(`${next.from}..${next.to}`);
  }, [write]);

  /** Request parameters: the preset, or from/to once a custom range is applied. */
  const params: { period: T } | DayRange | null = period !== 'custom' ? { period } : range;

  return { period, range, params, setPeriod, setRange };
}
