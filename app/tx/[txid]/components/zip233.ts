import type { TransactionData } from './types';

/**
 * The ZIP 233 amount this transaction removed from circulation, as a fixed
 * 8-decimal string, or null when it removed nothing or the amount was not
 * recorded. Exact: integer zatoshis, no floating point.
 */
export function removedFromCirculation(data: Pick<TransactionData, 'zip233AmountZat'>): string | null {
  const raw = data.zip233AmountZat;
  if (raw == null || !/^\d+$/.test(raw)) return null;
  const zat = BigInt(raw);
  if (zat <= BigInt(0)) return null;
  const unit = BigInt(100_000_000);
  return `${zat / unit}.${(zat % unit).toString().padStart(8, '0')}`;
}
