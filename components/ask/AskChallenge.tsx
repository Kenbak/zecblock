'use client';
import { useEffect, useRef, useState } from 'react';
interface Turnstile { render: (element: HTMLElement, options: Record<string, unknown>) => string; remove: (id: string) => void }
declare global { interface Window { turnstile?: Turnstile } }
let loading: Promise<void> | null = null;
function load() {
  if (window.turnstile) return Promise.resolve();
  if (!loading) loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true; script.onload = () => resolve();
    script.onerror = () => { script.remove(); loading = null; reject(new Error('Verification unavailable')); };
    document.head.appendChild(script);
  });
  return loading;
}
// The widget is invisible unless Cloudflare needs the visitor to interact, and
// it loads only once `armed` (the visitor starts a question, opens SQL or a
// dashboard refresh). Visitors who only read the page never contact Cloudflare.
export function AskChallenge({ siteKey, onToken, reset, armed = true }: { siteKey?: string | null; onToken: (token: string) => void; reset: number; armed?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!siteKey || !armed) return;
    let cancelled = false; let id: string | undefined;
    onToken(''); setError(false);
    // Only the loopback development harness accepts this official dummy token.
    // Production builds, remote hosts and real site keys still use Turnstile.
    if (process.env.NODE_ENV === 'development'
      && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
      && siteKey === '1x00000000000000000000AA') {
      onToken('XXXX.DUMMY.TOKEN.XXXX');
      return () => onToken('');
    }
    load().then(() => {
      if (cancelled || !host.current || !window.turnstile) return;
      id = window.turnstile.render(host.current, { sitekey: siteKey, action: 'ask', size: 'flexible', theme: 'auto', appearance: 'interaction-only', callback: (token: string) => { if (!cancelled) onToken(token); }, 'expired-callback': () => onToken(''), 'error-callback': () => { onToken(''); setError(true); } });
    }).catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; if (id) window.turnstile?.remove(id); };
  }, [siteKey, reset, onToken, attempt, armed]);
  return siteKey && armed ? <div><div ref={host} />{error ? <p role="alert" className="mt-2 text-xs text-warning">Verification could not load. <button type="button" className="underline" onClick={() => setAttempt(value => value + 1)}>Retry verification</button></p> : null}</div> : null;
}
