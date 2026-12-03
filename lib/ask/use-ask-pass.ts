'use client';
import { useCallback, useRef, useState } from 'react';
import { askPassUsable, exchangeAskPass, type AskPass } from './client';

// Holds the visitor's verification for Zift. `token` is what requests send as
// `challenge`: a signed pass when one is available, otherwise the raw
// Turnstile token. `release` is called after each request: it keeps a usable
// pass and only asks for a new challenge when the pass is spent or rejected.
export function useAskPass() {
  const [token, setToken] = useState('');
  const [reset, setReset] = useState(0);
  const pass = useRef<AskPass | null>(null);
  const onChallenge = useCallback((value: string) => {
    if (!value) { if (!askPassUsable(pass.current)) setToken(''); return; }
    if (askPassUsable(pass.current)) return;
    exchangeAskPass(value).then(next => { pass.current = next; setToken(next.pass); }).catch(() => setToken(value));
  }, []);
  const release = useCallback((rejected = false) => {
    const current = pass.current;
    if (!rejected && current) { current.uses--; if (askPassUsable(current)) { setToken(current.pass); return; } }
    pass.current = null; setToken(''); setReset(value => value + 1);
  }, []);
  return { token, reset, onChallenge, release };
}
