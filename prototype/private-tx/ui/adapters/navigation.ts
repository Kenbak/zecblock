import { localFragment } from './local-only';

// Shared components navigate with the Next.js router (for example the block
// page's arrow keys). Here a transaction, block or address destination becomes
// an in-page fragment, which the app opens as a private lookup; any other
// destination is ignored, so the private page never navigates elsewhere.
function go(href: string) {
  const fragment = localFragment(href);
  if (fragment) window.location.hash = fragment;
}

const router = { push: go, replace: go, back() {}, forward() {}, refresh() {}, prefetch() {} };

export function useRouter() {
  return router;
}
