'use client';

import { useEffect, useState } from 'react';

const PREFIX = 'zecblock:last-good:v1:';
const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface Stored<T> {
  data: T;
  savedAt: number;
}

export interface LastGoodData<T> {
  /** Live data when available; after a failed live request, the last good copy saved in this browser. */
  data: T | null;
  /** When `data` came from the browser copy instead of a live response, when it was saved (ms). */
  savedAt: number | null;
}

export function readLastGood<T>(key: string, maxAgeMs: number): Stored<T> | null {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored<T>;
    if (typeof parsed?.savedAt !== 'number' || parsed.data == null) return null;
    if (Date.now() - parsed.savedAt > maxAgeMs) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeLastGood<T>(key: string, data: T) {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify({ data, savedAt: Date.now() }));
  } catch {
    // Storage full or disabled: the live data still renders.
  }
}

/**
 * Keeps the last successful response for `key` in localStorage so a page load
 * whose first request fails can still show recent data instead of an empty
 * list. The copy is shown only once the live request has failed (`failed`),
 * never while it is still loading, so visitors never see saved data passed off
 * as current; callers label it with `savedAt`. It is read after mount (never
 * during render) to keep server and client HTML identical, and live data
 * always wins over it.
 */
export function useLastGoodData<T>(key: string, live: T | null, failed: boolean, maxAgeMs = DEFAULT_MAX_AGE_MS): LastGoodData<T> {
  const [stored, setStored] = useState<Stored<T> | null>(null);

  useEffect(() => {
    setStored(readLastGood<T>(key, maxAgeMs));
  }, [key, maxAgeMs]);

  useEffect(() => {
    if (live != null) writeLastGood(key, live);
  }, [key, live]);

  if (live != null) return { data: live, savedAt: null };
  return failed && stored ? { data: stored.data, savedAt: stored.savedAt } : { data: null, savedAt: null };
}
