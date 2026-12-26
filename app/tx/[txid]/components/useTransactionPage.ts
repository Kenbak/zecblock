'use client';

import { readApiData } from '@/lib/api-client';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { getApiUrl, isCrosslinkNetwork } from '@/lib/api-config';
import type { ActiveTab, HubQueueState, LookupState, RawTxData, TransactionData } from './types';
import { transformExpressTxData } from './transform-tx-data';
import { indexAnswer, nextPendingStep, type IndexAnswer } from './pending-lifecycle';

const HUB_POLL_MS = 15_000;
const HUB_RECHECK_MS = 60_000;
// After the hub stops reporting the transaction, how long to wait for it to
// reach the mempool or a block before falling back to not found.
const HUB_PUBLISHED_GRACE_MS = 5 * 60_000;
const HUB_UNAVAILABLE_RETRIES = 3;
const HUB_RETRY_MS = 10_000;

/** Whether the index has this transaction in a canonical block. */
async function askIndex(txid: string): Promise<IndexAnswer> {
  try {
    const res = await fetch(`${getApiUrl()}/v1/transactions/${txid}`);
    return indexAnswer(res.status, res.ok ? (await readApiData(res))?.status : undefined);
  } catch {
    return 'unavailable';
  }
}

export function useTransactionPage(txid: string) {
  const router = useRouter();
  const [data, setData] = useState<TransactionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [lookupState, setLookupState] = useState<LookupState>(null);
  const [blockFallbackChecked, setBlockFallbackChecked] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('summary');
  const [rawData, setRawData] = useState<RawTxData | null>(null);
  const [rawLoading, setRawLoading] = useState(false);
  const [priceUsd, setPriceUsd] = useState<number | null>(null);
  const [mempoolTx, setMempoolTx] = useState<any>(null);
  const [mempoolChecked, setMempoolChecked] = useState(false);
  const [leftMempool, setLeftMempool] = useState(false);
  const leftMempoolAtRef = useRef<number | null>(null);
  const mempoolPollRef = useRef<NodeJS.Timeout | null>(null);
  const [mempoolElapsed, setMempoolElapsed] = useState(0);
  const mempoolTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [hubQueue, setHubQueue] = useState<HubQueueState | null>(null);
  const [hubChecked, setHubChecked] = useState(false);

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(label);
      setTimeout(() => setCopiedText(null), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);

        const apiUrl = `${getApiUrl()}/v1/transactions/${txid}`;

        const response = await fetch(apiUrl);

        if (!response.ok) {
          if (response.status === 404 && isCrosslinkNetwork() && /^[a-fA-F0-9]{64}$/.test(txid)) {
            try {
              const finalizerRes = await fetch(`${getApiUrl()}/v1/crosslink/finalizers/${txid.toLowerCase()}`);
              if (finalizerRes.ok) {
                router.replace(`/finalizer/${txid.toLowerCase()}`);
                return;
              }
            } catch {
              /* fall through to not-found */
            }
          }
          setLookupState(response.status === 404 ? 'missing' : 'unavailable');
          throw new Error(
            response.status === 404 ? 'Transaction not found' : 'Transaction lookup unavailable',
          );
        }

        const txData = await readApiData(response);
        setLookupState('available');

        setData(transformExpressTxData(txData));
      } catch (error) {
        console.error('Error fetching transaction:', error);
        if (!(error instanceof Error && error.message === 'Transaction not found')) {
          setLookupState('unavailable');
        }
        setData(null);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [txid, router]);

  const transactionTimestamp = data?.timestamp;

  // A just-confirmed transaction gets its measured wait from a job that runs
  // each minute; refetch it a few times instead of showing nothing until reload.
  const waitPending = Boolean(data && !data.isCoinbase && data.confirmationWait == null
    && data.timestamp > 0 && Date.now() / 1000 - data.timestamp < 600);
  useEffect(() => {
    if (!waitPending) return;
    let attempts = 0;
    const timer = setInterval(async () => {
      attempts += 1;
      try {
        const res = await fetch(`${getApiUrl()}/v1/transactions/${txid}`);
        if (res.ok) {
          const wait = transformExpressTxData(await readApiData(res)).confirmationWait;
          if (wait) {
            setData((current) => (current ? { ...current, confirmationWait: wait } : current));
            clearInterval(timer);
          }
        }
      } catch {
        /* keep the page as it is */
      }
      if (attempts >= 5) clearInterval(timer);
    }, 30_000);
    return () => clearInterval(timer);
  }, [waitPending, txid]);

  useEffect(() => {
    if (!transactionTimestamp) return;
    const date = new Date(transactionTimestamp * 1000).toISOString().split('T')[0];
    fetch(`${getApiUrl()}/v1/network/price/at?date=${date}`)
      .then((res) => readApiData(res))
      .then((p) => {
        if (p.price_usd) setPriceUsd(p.price_usd);
      })
      .catch(() => {});
  }, [transactionTimestamp]);

  useEffect(() => {
    if (loading || data || blockFallbackChecked || lookupState !== 'missing') return;
    if (!/^[a-fA-F0-9]{64}$/.test(txid)) return;

    setBlockFallbackChecked(true);

    const checkBlock = async () => {
      try {
        const apiUrl = `${getApiUrl()}/v1/blocks/${txid}`;
        const res = await fetch(apiUrl);
        if (res.ok) {
          router.replace(`/block/${txid}`);
        }
      } catch {
        // Not a block hash either — stay on the "not found" view
      }
    };

    checkBlock();
  }, [loading, data, txid, blockFallbackChecked, lookupState, router]);

  const checkMempool = useCallback(async () => {
    try {
      const apiUrl = `${getApiUrl()}/v1/mempool/${txid}`;
      const res = await fetch(apiUrl);
      if (!res.ok) {
        setLookupState('unavailable');
        return null;
      }
      const result = await readApiData(res);
      if (result && result.inMempool) {
        setLookupState('available');
        setMempoolTx(result.transaction);
        leftMempoolAtRef.current = null;
        setLeftMempool(false);
        return true;
      }
      return false;
    } catch {
      setLookupState('unavailable');
      return null;
    }
  }, [txid]);

  // A migration sent through a zero-indexer shim waits at a hub, outside every
  // mempool, until the hub's next batch flush. Returns true when queued, false
  // when not, and null when the hub cannot be asked (the page stays not found).
  const checkHubQueue = useCallback(async (): Promise<boolean | null> => {
    try {
      const res = await fetch(`${getApiUrl()}/v1/hub/queue/${txid}`);
      if (res.status === 400 || res.status === 404) return false;
      if (!res.ok) return null;
      const result = await readApiData(res);
      if (!result?.queued) return false;
      setHubQueue({
        tipHeight: Number.isSafeInteger(result.tipHeight) ? result.tipHeight : null,
        nextFlushHeight: Number.isSafeInteger(result.nextFlushHeight) ? result.nextFlushHeight : null,
        flushIntervalBlocks: Number.isSafeInteger(result.flushIntervalBlocks) ? result.flushIntervalBlocks : 60,
        published: false,
      });
      return true;
    } catch {
      return null;
    }
  }, [txid]);

  useEffect(() => {
    if (loading || data || !blockFallbackChecked || mempoolChecked || lookupState !== 'missing') return;
    if (!/^[a-fA-F0-9]{64}$/.test(txid)) return;

    setMempoolChecked(true);
    checkMempool().then(async (inMempool) => {
      if (inMempool === false) {
        // An unavailable hub (down, slow or over budget) is retried a few times
        // before the page settles on not found.
        for (let attempt = 0; attempt < HUB_UNAVAILABLE_RETRIES; attempt += 1) {
          if ((await checkHubQueue()) !== null) break;
          await new Promise((resolve) => setTimeout(resolve, HUB_RETRY_MS));
        }
      }
      setHubChecked(true);
    });
  }, [loading, data, blockFallbackChecked, txid, mempoolChecked, lookupState, checkMempool, checkHubQueue]);

  // While queued: look for the transaction on chain and in the mempool every
  // HUB_POLL_MS, and re-ask the hub every HUB_RECHECK_MS. The API caches the
  // hub's answer per txid, so open pages do not add hub load beyond that.
  const hubQueued = hubQueue !== null;
  useEffect(() => {
    if (!hubQueued || data || mempoolTx) return;

    let lastHubCheck = Date.now();
    let publishedAt: number | null = null;

    const poll = async () => {
      try {
        const index = await askIndex(txid);
        if (index === 'confirmed') {
          window.location.reload();
          return;
        }
        if (await checkMempool()) return;

        if (Date.now() - lastHubCheck < HUB_RECHECK_MS) return;
        lastHubCheck = Date.now();
        const stillQueued = await checkHubQueue();
        if (stillQueued === false && !publishedAt) {
          publishedAt = Date.now();
          setHubQueue((current) => (current ? { ...current, published: true } : current));
        }
        if (publishedAt && Date.now() - publishedAt > HUB_PUBLISHED_GRACE_MS) {
          if (index === 'noncanonical') {
            window.location.reload();
            return;
          }
          setHubQueue(null);
        }
      } catch {}
    };

    const interval = setInterval(poll, HUB_POLL_MS);
    return () => clearInterval(interval);
  }, [hubQueued, data, mempoolTx, txid, checkMempool, checkHubQueue]);

  useEffect(() => {
    if (!mempoolTx || data) return;

    const startTime = Date.now();
    setMempoolElapsed(0);

    mempoolTimerRef.current = setInterval(() => {
      setMempoolElapsed(Math.floor((Date.now() - startTime) / 1000));
    }, 1000);

    // `checkMempool` replaces `mempoolTx` while it is pending, which restarts
    // this effect, so the time it went missing is kept in a ref.
    const poll = async () => {
      const index = await askIndex(txid);
      const inMempool = index === 'confirmed' ? null : await checkMempool();
      const step = nextPendingStep(leftMempoolAtRef.current, index, inMempool, Date.now());
      // The reloaded page shows the record: confirmed, or reorganized.
      if (step.kind === 'confirmed' || step.kind === 'noncanonical') {
        window.location.reload();
        return;
      }
      if (step.kind === 'gone') {
        // Stays flagged, so the page says it left the mempool, not "no record".
        // It has also left any hub queue it came from.
        setMempoolTx(null);
        setHubQueue(null);
        return;
      }
      leftMempoolAtRef.current = step.leftAt;
      setLeftMempool(step.leftAt !== null);
    };

    mempoolPollRef.current = setInterval(poll, 5_000);

    return () => {
      if (mempoolPollRef.current) clearInterval(mempoolPollRef.current);
      if (mempoolTimerRef.current) clearInterval(mempoolTimerRef.current);
    };
  }, [mempoolTx, data, txid, checkMempool]);

  return {
    data,
    loading,
    lookupState,
    blockFallbackChecked,
    copiedText,
    copyToClipboard,
    activeTab,
    setActiveTab,
    rawData,
    setRawData,
    rawLoading,
    setRawLoading,
    priceUsd,
    mempoolTx,
    mempoolChecked,
    leftMempool,
    mempoolElapsed,
    hubQueue,
    hubChecked,
  };
}
