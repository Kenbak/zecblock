export type Outcome = 'sent' | 'already-sent' | 'not-sent' | 'rejected' | 'unknown';

/** Fits the API's 1 MB request limit as hex. */
export const MAX_TX_BYTES = 500_000;

/** A 409 means the network already has it. Only a 400 is the node's refusal. Limits stop a request before the node; anything else leaves it uncertain. */
export function broadcastOutcome(status: number | null): Exclude<Outcome, 'sent'> {
  if (status === 409) return 'already-sent';
  if (status === 400) return 'rejected';
  if (status === 403 || status === 413 || status === 429) return 'not-sent';
  return 'unknown';
}
