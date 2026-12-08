'use client';

import { useEffect, useState } from 'react';

/** "Add this to your site": the web component from packages/bonsai. */
export function EmbedSnippet() {
  // The page's own host: Bonsai Testnet is served from its own name.
  const [base, setBase] = useState('https://bonsai-testnet.zecblock.com');
  useEffect(() => setBase(window.location.origin), []);
  const code = `<script type="module" src="${base}/embed/bonsai-try.js"></script>\n<zecblock-bonsai-try></zecblock-bonsai-try>`;
  const [copied, setCopied] = useState(false);
  return (
    <section className="rounded-xl border border-cipher-border bg-cipher-card p-5 sm:p-6" aria-labelledby="embed-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-xl">
          <p className="type-label uppercase text-muted mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> EMBED</p>
          <h2 id="embed-title" className="font-sans text-base font-medium text-primary">Add it to your site</h2>
          <p className="mt-2 text-sm text-secondary leading-relaxed">
            Two lines put this card on any page. Visitors make their key in their own browser; the card talks only to the ZecBlock API. Set <code className="font-mono text-xs text-primary">theme=&quot;light&quot;</code> or the <code className="font-mono text-xs text-primary">--zb-*</code> CSS variables to match your design.
          </p>
        </div>
        <button type="button" className="btn btn-md btn-secondary"
          onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ } }}>
          {copied ? 'Copied' : 'Copy code'}
        </button>
      </div>
      <pre className="mt-4 overflow-x-auto rounded-lg border border-cipher-border bg-cipher-bg p-4 font-mono text-xs leading-relaxed text-secondary"><code>{code}</code></pre>
    </section>
  );
}
