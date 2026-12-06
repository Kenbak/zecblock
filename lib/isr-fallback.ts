import { PHASE_PRODUCTION_BUILD } from 'next/constants';

export const ISR_BUILD_FALLBACK_ENV = 'CIPHERSCAN_ALLOW_BUILD_UPSTREAM_FALLBACK';

/**
 * The opt-in only applies while `next build` runs. Hosting platforms usually
 * expose build variables to runtime functions too; honouring the flag there
 * would cache empty shells over good ISR entries whenever the API blips.
 */
export function isIsrBuildFallbackEnabled(): boolean {
  return process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD
    && process.env[ISR_BUILD_FALLBACK_ENV] === '1';
}

/**
 * Return an explicit build-only shell in offline builds. Everywhere else, surface
 * the upstream failure so Next keeps the last successful ISR entry instead of
 * replacing it with an empty or unknown render.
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
