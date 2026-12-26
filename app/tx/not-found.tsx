import { MissingTransactionPage } from './MissingTransactionPage';

/**
 * Rendered when `[txid]/layout.tsx` calls notFound() for a well-formed ID that
 * is in neither the index, the mempool nor a hub queue. It sits above `[txid]`
 * because a boundary cannot catch its own segment's layout. Title, description
 * and robots come from that layout's metadata. Malformed IDs are answered
 * earlier, by proxy.ts.
 */
export default function TransactionNotFound() {
  return <MissingTransactionPage />;
}
