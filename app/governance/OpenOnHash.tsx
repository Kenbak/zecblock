'use client';

import { useEffect } from 'react';

/** Opens a folded <details> when the URL fragment points at it (e.g. a "How to vote ↓" link). */
export function OpenOnHash({ id }: { id: string }) {
  useEffect(() => {
    const open = () => {
      if (window.location.hash !== `#${id}`) return;
      const el = document.getElementById(id);
      if (el instanceof HTMLDetailsElement) el.open = true;
    };
    // A repeat click on the same fragment fires no hashchange, so also watch the links.
    const click = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.(`a[href="#${id}"]`)) setTimeout(open);
    };
    open();
    window.addEventListener('hashchange', open);
    document.addEventListener('click', click);
    return () => { window.removeEventListener('hashchange', open); document.removeEventListener('click', click); };
  }, [id]);
  return null;
}
