import type { ZNS } from 'zcashname-sdk';

export type NameRegistration = NonNullable<Awaited<ReturnType<ZNS['resolveNameOnServer']>>>;
export type NameEventsResult = Awaited<ReturnType<ZNS['events']>>;
export type NameEvent = NameEventsResult['events'][number];
export type NameAction = NameEvent['action'];
/** Display prices in whole USD from the SDK's pricing law; the ZNS mint sets the ZEC charge. */
export interface NamePricing {
  annualUsd: number;
  foreverUsd: number;
}
export type NameResolution =
  | { state: 'registered'; registration: NameRegistration }
  | { state: 'available' }
  | { state: 'error' };
export type NameSnapshot =
  | { state: 'registered'; registration: NameRegistration; events: NameEvent[] | null }
  | { state: 'available' }
  | { state: 'error' };
