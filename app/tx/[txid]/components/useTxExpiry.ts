'use client';

import { useEffect, useState } from 'react';
import { getApiUrl } from '@/lib/api-config';
import { readApiData } from '@/lib/api-client';
import type { TxExpiry } from './MissingTransaction';

/** Expiry of a missing transaction our node once held, or null when unknown. */
export function useTxExpiry(txid: string | undefined): TxExpiry | null {
  const [expiry, setExpiry] = useState<TxExpiry | null>(null);
  useEffect(() => {
    setExpiry(null);
    if (!txid) return;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(`${getApiUrl()}/v1/mempool/${txid}`, { signal: controller.signal });
        if (!res.ok) return;
        const { inMempool, expiry: found } = await readApiData(res);
        if (inMempool === false && Number.isSafeInteger(found?.height) && typeof found.expired === 'boolean') {
          setExpiry({ height: found.height, expired: found.expired });
        }
      } catch {
        // The page already says what is known without it.
      }
    })();
    return () => controller.abort();
  }, [txid]);
  return expiry;
}
