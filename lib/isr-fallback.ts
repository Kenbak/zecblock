import { PHASE_PRODUCTION_BUILD } from 'next/constants';

export const ISR_BUILD_FALLBACK_ENV = 'CIPHERSCAN_ALLOW_BUILD_UPSTREAM_FALLBACK';

/**
 * The opt-in only applies while `next build` runs. Hosting platforms usually
 * expose build variables to runtime functions too; honouring the flag there
 * would replace good ISR entries with empty renders whenever the API blips.
 */
export function isIsrBuildFallbackEnabled(): boolean {
  return process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD
    && process.env[ISR_BUILD_FALLBACK_ENV] === '1';
}

/**
 * For pages that always have a recent cached copy (homepage, latest lists,
 * network snapshots): surface the upstream failure so Next keeps the last
 * successful ISR entry. Offline builds may opt in to an explicit shell.
 */
export function retainLastGoodOrBuildFallback<T>(
  fallback: T,
  error: unknown,
  context: string,
): T {
  if (isIsrBuildFallbackEnabled()) return fallback;
  if (error instanceof Error) {
    if (error instanceof DOMException) {
      throw new Error(`${context}: ${error.message}`, { cause: error });
    }
    throw error;
  }
  throw new Error(`${context} is unavailable`, { cause: error });
}

/**
 * For long-tail detail pages (blocks, transactions, addresses), which often
 * have no cached copy to keep: render the client-loading shell so the browser
 * fetches the data, instead of an error page.
 */
export function clientShellWhenUnavailable<T>(fallback: T, context: string): T {
  console.warn(`${context} is unavailable; rendering the client-loading shell`);
  return fallback;
}
