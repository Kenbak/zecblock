// Public defaults from server/api/server.js, abuse-guards.js and v1/config.js.
export const RATE_LIMITS = [
  ['General HTTP requests', '600 per minute per IP'],
  ['Address lookups (/v1/addresses)', '120 per minute per IP'],
  ['/v1/scan/orchard', '5 per minute per IP'],
  ['/v1/scan/lightwalletd', '3 per minute per IP'],
  ['New WebSocket connections', '10 per minute per IP'],
  ['Open WebSocket connections', '50 per client'],
] as const;

export const RATE_GUIDANCE = 'Limits can change. HTTP RateLimit headers are authoritative for the quota they report. Additional endpoint limits can apply. On HTTP 429, wait for Retry-After.';

// Public messages from server/api/server.js. Both block and transaction
// notifications can arrive before full details are available.
export const WS_GUIDANCE = 'Use a native client. Browser pages on other sites are refused. This feed is separate from the versioned v1 contract. Messages are JSON with type and data. The server sends a ping every 30 seconds. Respond with a pong.';
export const WS_EVENTS = [
  ['chain_tip', 'On connection, when available, the tip includes height, hash and timestamp.'],
  ['new_block', 'A block can arrive with just height and hash. A full record also includes timestamp, transaction_count and size. Height and timestamp can be strings.'],
  ['mempool_tx', 'May contain only txid. Details can include size, fee (null when the node does not report it), time (Unix seconds), inputCount, outputCount, totalOutput, hasSapling, hasOrchard, hasIronwood and hasBonsai.'],
  ['mempool_removed', 'Includes txid and reason (mined or invalidated).'],
] as const;
