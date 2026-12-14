/**
 * Transparent coinbase recipients that are protocol funding, never a miner:
 * ZIP 214 Major Grants (ZCG) funding-stream addresses and the one-time NU6.1
 * lockbox disbursement. On mainnet the ZCG stream ends at NU8 (3,685,000),
 * when ZIP 1018 redirects its 8% into the FDLDF lockbox, which has no address.
 * Mirrors the funding-stream entries in server/api/mining-pools.js.
 */
export const FUNDING_STREAM_RECIPIENTS: Readonly<Record<string, string>> = Object.freeze({
  t3cFfPt1Bcvgez9ZbMBFWeZsskxTkPzGCow: 'Funding stream',
  t1MkHnkxVjNpNbCrSs3AJ8J7ZSp6NTYiUcG: 'Funding stream',
  t3ev37Q2uL1sfTsiJQJiWJoFzQpDhmnUwYo: 'Lockbox disbursement',
  t2HifwjUj9uyxr9bknR8LFuQbc98c3vkXtu: 'Funding stream',
  t2RnBRiqrN1nW4ecZs1Fj3WWjNdnSs4kiX8: 'Lockbox disbursement',
});

/** Label of a non-miner coinbase output: its funding role, or a neutral "Recipient". */
export function coinbaseRecipientLabel(address: string): string {
  return Object.hasOwn(FUNDING_STREAM_RECIPIENTS, address) ? FUNDING_STREAM_RECIPIENTS[address] : 'Recipient';
}
