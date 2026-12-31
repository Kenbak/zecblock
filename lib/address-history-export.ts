import { readApiData } from './api-client';
import { toCsv, zatToZecString } from './csv';
import { parseSafeZatoshi } from './format-numbers';

interface HistoryPage {
  balanceZat?: string | null;
  transactions: {
    txid: string;
    blockHeight: number;
    blockTime: string;
    netChange: number | string;
    txIndex?: number;
    counterparty?: string | null;
    hasOrchard?: boolean;
    hasSapling?: boolean;
    hasIronwood?: boolean;
  }[];
  pagination: { total: number; hasNext: boolean; nextCursor: string | null; snapshotHeight: number };
}

interface Options {
  address: string;
  currency: string;
  apiUrl: string;
  from?: string;
  to?: string;
  signal: AbortSignal;
  progress: (read: number, total: number) => void;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

// Strictly inside each period, so a clock slightly behind the API still gets the oldest day.
function pricePeriod(oldest: string, now: number) {
  const days = Math.floor(now / 86_400_000) - Date.parse(oldest) / 86_400_000;
  if (days < 30) return '30d';
  if (days < 90) return '90d';
  if (days < 180) return '180d';
  if (days < 365) return '1y';
  if (days < 730) return '2y';
  return 'all';
}

const LIMIT = 10_000;
export const partialNotice = 'Incomplete: stopped at 10,000 transactions. Older transactions are not in this file.';

export async function exportAddressHistory({
  address, currency, apiUrl, from = '', to = '', signal, progress,
  fetch: request = fetch, now = Date.now, sleep = wait,
}: Options) {
  if (from && to && from > to) throw new Error('Invalid range');
  // Space every attempt, including retries, to leave room for browsing.
  let delay = 0;
  async function get<T>(path: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      if (delay) await sleep(delay, signal);
      signal.throwIfAborted();
      delay = 700;
      const response = await request(apiUrl + path, { signal, cache: 'no-store' }).catch(() => null);
      signal.throwIfAborted();
      if (response?.ok) return readApiData<T>(response);
      if (response?.status === 429) {
        const retry = response.headers.get('Retry-After');
        const ms = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry ?? '') - now();
        delay = Math.min(60_000, Math.max(delay, ms || 1000));
      } else if (response && response.status < 500) {
        throw new Error('Request rejected');
      }
      if (attempt === 2) throw new Error('Retries exhausted');
    }
  }

  const seen = new Set<string>();
  const rows: string[][] = [];
  let oldest = '';
  const path = `/v1/addresses/${encodeURIComponent(address)}?limit=100`;
  let cursor = '';
  let snapshot: HistoryPage['pagination'] | undefined;
  let startingBalance: string | null = null;
  let balance: bigint | null = null;
  let partial = false;
  for (let page = 1; ; page++) {
    const { balanceZat, transactions, pagination } = await get<HistoryPage>(
      path + (cursor ? `&page=${page}&cursor=${encodeURIComponent(cursor)}` : ''),
    );
    if (page === 1 && typeof balanceZat === 'string' && /^\d+$/.test(balanceZat)) {
      startingBalance = balanceZat;
      balance = BigInt(balanceZat);
    } else if (balanceZat !== startingBalance) {
      balance = null;
    }
    snapshot ??= pagination;
    const { total, hasNext, nextCursor, snapshotHeight } = pagination;
    // Too long to read to its beginning, so its balances could not be checked.
    if (total > LIMIT) balance = null;
    if (!Number.isSafeInteger(total) || total < 0 || total !== snapshot.total || !Number.isSafeInteger(snapshotHeight) ||
        snapshotHeight !== snapshot.snapshotHeight || !Array.isArray(transactions) ||
        transactions.length !== Math.min(100, total - seen.size) ||
        hasNext !== (seen.size + transactions.length < total) || (hasNext && !nextCursor)) {
      throw new Error('Inconsistent history');
    }
    let pastStart = false;
    for (const tx of transactions) {
      if (!tx.txid || seen.has(tx.txid) || !/^\d+$/.test(tx.blockTime) || !Number.isSafeInteger(tx.blockHeight)) {
        throw new Error('Invalid transaction');
      }
      seen.add(tx.txid);
      const timestamp = new Date(Number(tx.blockTime) * 1000).toISOString().replace('.000Z', 'Z');
      const day = timestamp.slice(0, 10);
      // Pages are ordered by height, and block times can run up to about two
      // hours out of order: stop only once rows are clearly older than From.
      if (from && Number(tx.blockTime) * 1000 < Date.parse(from) - 3 * 3_600_000) pastStart = true;
      // Undo every change in chain order, even outside the requested dates.
      const amount = parseSafeZatoshi(tx.netChange);
      const after = balance;
      if (balance !== null) {
        balance -= BigInt(amount);
        if (balance < BigInt(0)) balance = null;
      }
      if (day < from || (to && day > to)) continue;
      if (!oldest || day < oldest) oldest = day;
      const shielded = tx.hasOrchard || tx.hasSapling || tx.hasIronwood;
      rows.push([timestamp, amount > 0 ? 'received' : 'sent', zatToZecString(String(amount)), '',
        tx.counterparty || (tx.txIndex === 0 ? 'coinbase' : shielded && amount ? 'shielded' : ''), String(tx.blockHeight), tx.txid,
        after === null ? '' : zatToZecString(after)]);
    }
    progress(seen.size, total);
    if (!hasNext) {
      if (balance !== BigInt(0)) balance = null;
      break;
    }
    // Balances are only written once the whole history adds up to zero, so read on to check them.
    if (pastStart && balance === null) break;
    if (seen.size >= LIMIT) {
      partial = true;
      break;
    }
    cursor = nextCursor ?? '';
  }

  const balancesUnavailable = balance === null;
  if (balancesUnavailable) {
    for (const row of rows) row[7] = '';
  }
  const asOf = now();
  const today = new Date(asOf).toISOString().slice(0, 10);
  let pricesUnavailable = false;
  if (currency === 'ZEC' && oldest && oldest < today) {
    try {
      const { points } = await get<{ points: { date: string; priceUsd: number | null }[] }>(
        `/v1/valuation/history?period=${pricePeriod(oldest, asOf)}`,
      );
      const prices = new Map(points.map(point => [point.date.slice(0, 10), point.priceUsd]));
      pricesUnavailable = prices.size === 0;
      for (const row of rows) {
        const day = row[0].slice(0, 10);
        const price = prices.get(day);
        if (day < today && price && price > 0 && Number.isFinite(price)) row[3] = String(price);
      }
    } catch {
      pricesUnavailable = true;
    }
  }
  signal.throwIfAborted();
  const count = rows.length;
  if (partial) rows.push([partialNotice, '', '', '', '', '', '', '']);
  const range = from || to ? `-${from || 'start'}-${to || 'end'}` : '';
  const filename = `address-${address.slice(0, 12)}-history${range}${partial ? '-partial' : ''}.csv`;
  const csv = toCsv(['Date (UTC)', 'Type', `Amount (${currency})`, 'ZEC price (USD, UTC day)',
    'Counterparty', 'Block', 'Transaction ID', `Balance after (${currency})`], rows);
  return { csv, filename, count, partial, pricesUnavailable, balancesUnavailable };
}
