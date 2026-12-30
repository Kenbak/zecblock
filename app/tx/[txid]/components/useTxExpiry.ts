'use client';

import { useEffect, useState } from 'react';
import { getApiUrl } from '@/lib/api-config';
import { readApiData } from '@/lib/api-client';
import type { TxExpiry } from './MissingTransaction';

const TIMEOUT_MS = 6_000;

/** Expiry of a missing transaction our node once held: undefined while checking, null when unknown. */
export function useTxExpiry(txid: string | undefined): TxExpiry | null | undefined {
  const [expiry, setExpiry] = useState<TxExpiry | null | undefined>(txid ? undefined : null);
  useEffect(() => {
    setExpiry(txid ? undefined : null);
    if (!txid) return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    (async () => {
      let answer: TxExpiry | null = null;
      try {
        const res = await fetch(`${getApiUrl()}/v1/mempool/${txid}`, { signal: controller.signal });
        const { inMempool, expiry: found } = res.ok ? await readApiData(res) : { inMempool: null, expiry: null };
        if (inMempool === false && Number.isSafeInteger(found?.height) && typeof found.expired === 'boolean') {
          answer = { height: found.height, expired: found.expired };
        }
      } catch {
        // Unknown: the page says what it knows without it.
      }
      clearTimeout(timer);
      if (active) setExpiry(answer);
    })();
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [txid]);
  return expiry;
}
