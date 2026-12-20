// ZecBlock Zcash API client. No API key needed for public reads.
// Docs: https://zecblock.com/docs · OpenAPI: https://zecblock.com/openapi-v1.json

export const BASE_URLS = {
  mainnet: 'https://api.zecblock.com/v1',
  testnet: 'https://api.testnet.zecblock.com/v1',
};

export class ZecBlockError extends Error {
  constructor(status, problem, retryAfter) {
    super(problem?.detail || problem?.title || `HTTP ${status}`);
    this.name = 'ZecBlockError';
    this.status = status;
    this.problem = problem;
    /** Seconds to wait before retrying, from Retry-After on HTTP 429. */
    this.retryAfter = retryAfter;
  }
}

export function createClient({ network = 'mainnet', baseUrl, fetch: fetchImpl = globalThis.fetch } = {}) {
  const base = (baseUrl || BASE_URLS[network]);
  if (!base) throw new Error(`Unknown network: ${network}`);
  if (typeof fetchImpl !== 'function') throw new Error('No fetch available; pass { fetch }');

  /** GET any v1 path, e.g. get('/blocks', { limit: 5 }). Resolves to { data, meta }. */
  async function get(path, query = {}) {
    const url = new URL(base.replace(/\/$/, '') + (path.startsWith('/') ? path : `/${path}`));
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    const res = await fetchImpl(url, { headers: { accept: 'application/json' } });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const retry = Number(res.headers.get('retry-after'));
      throw new ZecBlockError(res.status, body, Number.isFinite(retry) ? retry : undefined);
    }
    return body;
  }

  const id = value => encodeURIComponent(String(value));
  return {
    get,
    /** Recent blocks, newest first. Page with meta.page.nextCursor. */
    blocks: ({ limit, cursor } = {}) => get('/blocks', { limit, cursor }),
    /** One block by height or hash. */
    block: heightOrHash => get(`/blocks/${id(heightOrHash)}`),
    /** Recent transactions. */
    transactions: ({ limit, cursor } = {}) => get('/transactions', { limit, cursor }),
    /** One transaction by its 64-character hash. */
    transaction: txid => get(`/transactions/${id(txid)}`),
    /** Public activity of a transparent address (t1…, t3… or Bonsai tu1…). */
    address: address => get(`/addresses/${id(address)}`),
    /** Transactions waiting in the mempool. */
    mempool: () => get('/mempool'),
    /** Shielded pool balances (Sprout, Sapling, Orchard, Ironwood) and transparent supply, in zatoshis. */
    pools: () => get('/shielded-pools/overview'),
    /** Async iterator over every item of a cursor-paginated list. */
    async *paginate(path, query = {}) {
      let cursor;
      do {
        const page = await get(path, { ...query, cursor });
        yield* page.data;
        cursor = page.meta?.page?.nextCursor;
      } while (cursor);
    },
  };
}

/** Zatoshi decimal string or number → ZEC decimal string, without float rounding. */
export function zatToZec(zat) {
  const value = BigInt(zat);
  const sign = value < 0n ? '-' : '';
  const abs = value < 0n ? -value : value;
  const whole = abs / 100000000n;
  const frac = (abs % 100000000n).toString().padStart(8, '0').replace(/0+$/, '');
  return `${sign}${whole}${frac ? `.${frac}` : ''}`;
}
