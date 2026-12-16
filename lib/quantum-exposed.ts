/**
 * The full list of exposed transparent balances at /quantum/exposed: page
 * size, size filters and crawlable URLs. Shared by the server page (params,
 * metadata) and the client table.
 */

export const EXPOSED_PATH = '/quantum/exposed';
export const EXPOSED_PAGE_SIZE = 20;
/** /v1/transparent/exposed sorts by balance only up to this offset. */
export const EXPOSED_MAX_OFFSET = 100_000;
export const EXPOSED_MAX_PAGE = Math.floor(EXPOSED_MAX_OFFSET / EXPOSED_PAGE_SIZE) + 1;

/** Minimum-balance filters, in whole ZEC; 0 lists every exposed address with a balance. */
export const EXPOSED_SIZES = [
  { id: '0', label: 'All', zec: 0 },
  { id: '1000', label: '≥ 1K', zec: 1_000 },
  { id: '10000', label: '≥ 10K', zec: 10_000 },
  { id: '100000', label: '≥ 100K', zec: 100_000 },
] as const;
export type ExposedSizeId = typeof EXPOSED_SIZES[number]['id'];

/** Crawlable URL of one page of the list; page 1 with no filter is the canonical page. */
export function exposedHref(size: ExposedSizeId, page: number): string {
  const params = new URLSearchParams();
  if (size !== '0') params.set('min', size);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return query ? `${EXPOSED_PATH}?${query}` : EXPOSED_PATH;
}

type Param = string | string[] | undefined;

/**
 * `?min=` and `?page=` from the URL, or null when either is malformed or out
 * of range (the page answers 404). Absent values mean the default.
 */
export function parseExposedParams(params: { min?: Param; page?: Param }): { size: ExposedSizeId; page: number } | null {
  if (Array.isArray(params.min) || Array.isArray(params.page)) return null;
  const size = params.min === undefined ? '0' : EXPOSED_SIZES.find(s => s.id === params.min && s.id !== '0')?.id;
  if (!size) return null;
  if (params.page === undefined) return { size, page: 1 };
  if (!/^[1-9]\d{0,4}$/.test(params.page)) return null;
  const page = Number(params.page);
  if (page > EXPOSED_MAX_PAGE) return null;
  return { size, page };
}
