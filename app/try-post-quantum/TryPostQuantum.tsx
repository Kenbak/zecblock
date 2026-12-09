'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiUrl } from '@/lib/api-config';
import { CURRENCY } from '@/lib/config';
import {
  BONSAI_SIGNATURE_BYTES, ECDSA_SIGNATURE_BYTES, formatZat, getCoins, getConfig, loadBonsai, requestCoins,
  createSession, signAndSend, waitForCoins, waitForConfirmation,
  type BonsaiWasm, type ChainConfig, type Coin, type SentTransaction, type Session,
} from '../../packages/bonsai/src/core';
import { BonsaiTreeLive, type TreeStage } from './BonsaiTreeLive';
import styles from './try.module.css';

const WASM_BASE = '/wasm/bonsai/';
const STORAGE_KEY = 'zecblock.bonsai-try.v1';
const VIZOR_BONSAI_URL = 'https://github.com/chainapsis/vizor-wallet/releases/tag/release/v0.0.68-bonsai.7';

type Phase =
  | 'idle' | 'loading' | 'keyed'
  | 'funding' | 'confirming' | 'funded'
  | 'signing' | 'sent' | 'confirmed';

type StepState = 'pending' | 'active' | 'busy' | 'done' | 'error';

const pqText = 'text-cipher-pq';

function StepDot({ n, state }: { n: number; state: StepState }) {
  const base = `${styles.dot} flex h-8 w-8 flex-none items-center justify-center rounded-full border font-mono text-sm`;
  if (state === 'done') {
    return (
      <span className={`${base} border-cipher-pq/50 bg-cipher-pq/10 ${pqText}`} aria-label="Done">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
    );
  }
  if (state === 'busy') {
    return (
      <span className={`${base} border-cipher-gold/50 text-cipher-gold`} aria-label="In progress">
        <svg width="16" height="16" viewBox="0 0 24 24" className={styles.spin} aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
      </span>
    );
  }
  if (state === 'error') return <span className={`${base} border-danger/60 text-danger`} aria-label="Failed">!</span>;
  return <span className={`${base} ${state === 'active' ? 'border-cipher-gold/60 text-cipher-gold' : 'border-cipher-border text-muted'}`}>{n}</span>;
}

function Step({ n, state, title, children }: { n: number; state: StepState; title: string; children?: React.ReactNode }) {
  return (
    <li className={`${styles.step} ${state === 'pending' ? styles.stepIdle : ''} flex gap-4 py-4 border-t border-cipher-border first:border-t-0`}>
      <StepDot n={n} state={state} />
      <div className="min-w-0 flex-1 pt-1">
        <p className="font-sans text-sm font-medium text-primary">{title}</p>
        <div className="mt-1 font-mono text-xs text-secondary [overflow-wrap:anywhere]">{children}</div>
      </div>
    </li>
  );
}

/**
 * A post on X about the visitor's transaction, opened only when they click
 * (a link to X's compose page; this page makes no request to X itself).
 */
function shareOnXUrl(sent: SentTransaction): string {
  const ms = Math.max(1, Math.round(sent.signMs));
  const text = `I just sent my first post-quantum transaction on Zcash, signed in my browser with a Bonsai hash-based signature in ${ms} ms.\n\nTry it on Bonsai Testnet, via @zecblock:`;
  const url = typeof window === 'undefined' ? 'https://bonsai-testnet.zecblock.com/try-post-quantum' : `${window.location.origin}/try-post-quantum`;
  return `https://x.com/intent/post?${new URLSearchParams({ text, url })}`;
}

function shortAddress(address: string) {
  return address.length > 28 ? `${address.slice(0, 16)}…${address.slice(-10)}` : address;
}

function Readout({ label, short, value, accent }: { label: string; short?: string; value: string; accent?: boolean }) {
  return (
    <div className="min-w-0 rounded-lg border border-cipher-border bg-cipher-bg/40 px-3 py-2.5">
      <p className={`font-mono text-sm sm:text-base tabular-nums whitespace-nowrap ${accent ? pqText : 'text-primary'}`}>{value}</p>
      <p className="type-label uppercase text-muted mt-0.5 truncate">{short ? <><span className="sm:hidden">{short}</span><span className="hidden sm:inline">{label}</span></> : label}</p>
    </div>
  );
}

export function TryPostQuantum({ networkName, intro }: { networkName: string; intro?: React.ReactNode }) {
  const apiBase = getApiUrl();
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<{ step: 1 | 2 | 3; message: string } | null>(null);
  const [config, setConfig] = useState<ChainConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [fundTxid, setFundTxid] = useState<string | null>(null);
  const [coins, setCoins] = useState<Coin[]>([]);
  const [sent, setSent] = useState<SentTransaction | null>(null);
  const [blockHeight, setBlockHeight] = useState<number | null>(null);
  const [destMode, setDestMode] = useState<'faucet' | 'custom'>('faucet');
  const [customDest, setCustomDest] = useState('');
  const [destError, setDestError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const wasmRef = useRef<BonsaiWasm | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const leaf = useRef(Math.floor(Math.random() * 32)).current;

  useEffect(() => {
    getConfig(apiBase).then(setConfig).catch((e) => setConfigError(e instanceof Error ? e.message : 'The faucet is unavailable.'));
    return () => abortRef.current?.abort();
  }, [apiBase]);

  const save = useCallback((patch: Record<string, string | null>) => {
    try {
      const prev = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '{}');
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...prev, ...patch }));
    } catch { /* storage unavailable: no resume */ }
  }, []);

  const wasm = useCallback(async () => {
    if (!wasmRef.current) wasmRef.current = await loadBonsai(WASM_BASE);
    return wasmRef.current;
  }, []);

  // Resume an unfinished try after a reload: same key, its confirmed coins.
  useEffect(() => {
    if (!config) return;
    let saved: { seed?: string; sent?: string } = {};
    try { saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '{}'); } catch { return; }
    if (!saved.seed || saved.sent) return;
    let cancelled = false;
    (async () => {
      const w = await wasm();
      const s = createSession(w, config.network, saved.seed);
      const found = await getCoins(apiBase, s.address).catch(() => []);
      if (cancelled) return;
      setSession(s);
      if (found.length) { setCoins(found); setPhase('funded'); } else setPhase('keyed');
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [config, apiBase, wasm]);

  const createKey = useCallback(async () => {
    if (!config) return;
    setError(null);
    setPhase('loading');
    try {
      const w = await wasm();
      const s = createSession(w, config.network);
      setSession(s);
      save({ seed: s.exportSeed(), sent: null });
      setPhase('keyed');
    } catch (e) {
      setError({ step: 1, message: e instanceof Error ? e.message : 'Could not create the key.' });
      setPhase('idle');
    }
  }, [config, wasm, save]);

  const fund = useCallback(async () => {
    if (!session) return;
    setError(null);
    setPhase('funding');
    abortRef.current = new AbortController();
    try {
      const paid = await requestCoins(apiBase, session.address);
      setFundTxid(paid.txid);
      setPhase('confirming');
      const found = await waitForCoins(apiBase, session.address, { signal: abortRef.current.signal });
      setCoins(found);
      setPhase('funded');
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setError({ step: 2, message: e instanceof Error ? e.message : 'The faucet could not send.' });
      setPhase('keyed');
    }
  }, [session, apiBase]);

  const send = useCallback(async () => {
    if (!session || !config || !coins.length) return;
    let to: string | undefined;
    if (destMode === 'custom') {
      try {
        to = (await wasm()).canonicalAddress(customDest.trim(), config.network);
      } catch {
        setDestError(`Enter a Bonsai address for ${networkName} (tutest1…).`);
        return;
      }
    }
    setError(null);
    setPhase('signing');
    abortRef.current = new AbortController();
    try {
      // Let the path animation start before the main thread is busy signing.
      await new Promise((r) => setTimeout(r, 450));
      const tx = await signAndSend(await wasm(), apiBase, config, session, coins, to);
      setSent(tx);
      save({ sent: tx.txid });
      setPhase('sent');
      const height = await waitForConfirmation(apiBase, tx.txid, { signal: abortRef.current.signal });
      setBlockHeight(height);
      setPhase('confirmed');
      save({ seed: null, sent: null });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setError({ step: 3, message: e instanceof Error ? e.message : 'Could not send.' });
      setPhase((p) => (p === 'sent' ? 'sent' : 'funded'));
    }
  }, [session, config, coins, destMode, customDest, wasm, apiBase, networkName, save]);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    save({ seed: null, sent: null });
    setSession(null); setCoins([]); setSent(null); setFundTxid(null); setBlockHeight(null); setError(null);
    setPhase('idle');
    getConfig(apiBase).then(setConfig).catch(() => {});
  }, [apiBase, save]);

  const copy = useCallback(async () => {
    if (!session) return;
    try { await navigator.clipboard.writeText(session.address); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ }
  }, [session]);

  const order: Phase[] = ['idle', 'loading', 'keyed', 'funding', 'confirming', 'funded', 'signing', 'sent', 'confirmed'];
  const at = order.indexOf(phase);
  const stateOf = (step: 1 | 2 | 3): StepState => {
    if (error?.step === step) return 'error';
    const [start, busyFrom, doneAt] = step === 1 ? [0, 1, 2] : step === 2 ? [2, 3, 5] : [5, 6, 8];
    if (at >= doneAt) return 'done';
    if (at >= busyFrom) return 'busy';
    if (at >= start) return 'active';
    return 'pending';
  };

  const treeStage: TreeStage = phase === 'idle' || phase === 'loading' ? 'idle'
    : phase === 'keyed' || phase === 'funding' || phase === 'confirming' ? 'grown'
    : phase === 'funded' ? 'funded'
    : phase === 'signing' ? 'signing'
    : phase === 'sent' ? 'signed' : 'confirmed';

  const drip = config ? formatZat(config.faucet.dripZat) : '…';
  const busy = phase === 'loading' || phase === 'funding' || phase === 'confirming' || phase === 'signing' || phase === 'sent';
  const unavailable = configError || (config && !config.active);

  // One thing at a time in the action row: a button when the visitor acts, a quiet
  // status while the network works, and the outcome links once it is confirmed.
  const primaryBtn = 'inline-flex items-center gap-2 rounded-lg border border-cipher-pq/40 bg-cipher-pq/10 px-4 py-2 text-sm font-medium text-cipher-pq transition-colors hover:border-cipher-pq/60 hover:bg-cipher-pq/15 disabled:opacity-50';
  const waitingText = phase === 'loading' ? 'Growing your key…'
    : phase === 'funding' ? 'Asking the faucet…'
    : phase === 'confirming' ? 'Waiting for a block, about 25 s…'
    : phase === 'signing' ? 'Signing in your browser…'
    : phase === 'sent' ? 'Sent. Waiting for a block, about 25 s…' : null;
  let action: React.ReactNode = null;
  if (waitingText) {
    action = (
      <span className="inline-flex items-center gap-2 py-2 text-sm text-secondary" role="status">
        <svg width="16" height="16" viewBox="0 0 24 24" className={`${styles.spin} text-cipher-pq`} aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
        {waitingText}
      </span>
    );
  } else if (phase === 'idle') {
    action = <button type="button" className={primaryBtn} onClick={createKey} disabled={!config || Boolean(unavailable)}>Create a quantum-safe key</button>;
  } else if (phase === 'keyed') {
    action = <button type="button" className={primaryBtn} onClick={fund}>Get {drip} {CURRENCY}</button>;
  } else if (phase === 'funded') {
    action = <button type="button" className={primaryBtn} onClick={send}>Sign and send</button>;
  } else if (phase === 'confirmed' && sent) {
    action = (
      <>
        <Link href={`/tx/${sent.txid}`} prefetch={false} className={primaryBtn}>View transaction</Link>
        <a href={VIZOR_BONSAI_URL} target="_blank" rel="noopener noreferrer" className="btn btn-md btn-secondary inline-flex items-center gap-2">
          <Image src="/brands/vizor.png" alt="" width={18} height={18} className="rounded" />Try it in Vizor ↗
        </a>
        <a href={shareOnXUrl(sent)} target="_blank" rel="noopener noreferrer" className="btn btn-md btn-secondary inline-flex items-center gap-2">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" /></svg>Share on X
        </a>
        <button type="button" onClick={reset} className="btn btn-md btn-ghost">Do it again</button>
      </>
    );
  }

  const coinTotal = coins.reduce((s, c) => s + BigInt(c.valueZat), BigInt(0));

  return (
    // Desktop: intro and steps on the left, the key tree beside both. Phones: intro, tree, steps.
    <div className="grid gap-6 lg:gap-x-10 lg:gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
      {intro && <div className="lg:col-start-1 lg:row-start-1">{intro}</div>}
      <div className="lg:col-start-1 lg:row-start-2">
        <ol className="rounded-xl border border-cipher-border bg-cipher-card px-5 sm:px-6" aria-live="polite">
          <Step n={1} state={stateOf(1)} title="Create a quantum-safe key">
            {session ? (
              <span className="inline-flex items-center gap-2">
                <span title={session.address} className="text-primary">{shortAddress(session.address)}</span>
                <button type="button" onClick={copy} className="text-muted hover:text-primary underline-offset-2 hover:underline">{copied ? 'Copied' : 'Copy'}</button>
              </span>
            ) : error?.step === 1 ? <span className="text-danger">{error.message}</span> : 'Hash-based, made in this tab. It never leaves your browser.'}
          </Step>
          <Step n={2} state={stateOf(2)} title={`Get ${drip} ${CURRENCY} from the faucet`}>
            {error?.step === 2 ? <span className="text-danger">{error.message}</span>
              : coins.length ? <>+{formatZat(coinTotal)} {CURRENCY} · confirmed in block <span className="text-primary">#{coins[0].height.toLocaleString('en-US')}</span></>
              : phase === 'confirming' && fundTxid ? <>Sent by the faucet · <Link href={`/tx/${fundTxid}`} prefetch={false} className="text-primary hover:underline" target="_blank">{fundTxid.slice(0, 12)}…</Link> · waiting for a block (about 25 s)</>
              : `Test coins with no value, paid to your new post-quantum address.`}
          </Step>
          <Step n={3} state={stateOf(3)} title="Sign and send">
            {error?.step === 3 ? <span className="text-danger">{error.message}</span>
              : sent ? <>Signed in {Math.max(1, Math.round(sent.signMs))} ms · {sent.size.toLocaleString('en-US')}-byte transaction · {phase === 'confirmed' && blockHeight
                ? <>confirmed in block <Link href={`/block/${blockHeight}`} prefetch={false} className="text-primary hover:underline">#{blockHeight.toLocaleString('en-US')}</Link></>
                : 'in the mempool'}</>
              : `One Bonsai signature, ${BONSAI_SIGNATURE_BYTES.toLocaleString('en-US')} bytes, made in your browser.`}
            {/* The result opens inside this step (grid-rows 0fr -> 1fr), so the page grows smoothly. */}
            <div className={`${styles.expand} ${sent ? styles.expandOpen : ''}`} aria-hidden={!sent}>
              <div className="min-h-0 overflow-hidden">
                {sent && (
                  <div className="pt-4 font-sans">
                    <Link href={`/tx/${sent.txid}`} prefetch={false} className="block font-mono text-xs text-secondary hover:text-primary [overflow-wrap:anywhere]">{sent.txid}</Link>
                    <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <Readout label="Sent" value={`${formatZat(sent.amountZat)} ${CURRENCY}`} />
                      <Readout label="Fee" value={`${formatZat(sent.feeZat)} ${CURRENCY}`} />
                      <Readout label="Size" value={`${(sent.size / 1000).toFixed(1)} KB`} />
                      <Readout label="Signed in" value={`${Math.max(1, Math.round(sent.signMs))} ms`} accent />
                    </div>
                    <div className="mt-4 space-y-1.5">
                      {[
                        { name: 'ECDSA today', bytes: ECDSA_SIGNATURE_BYTES, cls: 'bg-cipher-border' },
                        { name: 'Bonsai', bytes: BONSAI_SIGNATURE_BYTES, cls: 'bg-cipher-pq' },
                      ].map((row) => (
                        <div key={row.name} className="grid grid-cols-[84px_minmax(0,1fr)_64px] items-center gap-3">
                          <span className="text-xs text-secondary">{row.name}</span>
                          <span className="h-1.5 rounded-full bg-cipher-border/40 overflow-hidden">
                            <span className={`${styles.bar} block h-full rounded-full ${row.cls}`} style={{ width: `${Math.max(1, (row.bytes / BONSAI_SIGNATURE_BYTES) * 100)}%` }} />
                          </span>
                          <span className="font-mono text-xs text-primary text-right tabular-nums">{row.bytes.toLocaleString('en-US')} B</span>
                        </div>
                      ))}
                    </div>
                    <p className="mt-2 text-caption text-muted">About 108 times larger, built only from hash functions, which Shor’s algorithm does not break.</p>
                  </div>
                )}
              </div>
            </div>
            {(phase === 'funded') && (
              <fieldset className="mt-3 space-y-2 font-sans text-sm">
                <legend className="sr-only">Where to send</legend>
                <label className="flex items-center gap-2 cursor-pointer text-secondary">
                  <input type="radio" name="dest" checked={destMode === 'faucet'} onChange={() => setDestMode('faucet')} className="accent-cipher-pq" />
                  Back to the faucet, for the next person
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-secondary">
                  <input type="radio" name="dest" checked={destMode === 'custom'} onChange={() => setDestMode('custom')} className="accent-cipher-pq" />
                  To another Bonsai address, such as your Vizor wallet
                </label>
                {destMode === 'custom' && (
                  <div>
                    <input type="text" value={customDest} spellCheck={false} autoComplete="off"
                      onChange={(e) => { setCustomDest(e.target.value); setDestError(null); }}
                      placeholder="tutest1…" aria-label="Bonsai address" aria-invalid={Boolean(destError)}
                      className="w-full rounded-lg border border-cipher-border bg-cipher-bg px-3 py-2 font-mono text-xs text-primary outline-none focus:border-cipher-pq/60" />
                    {destError && <p className="mt-1 text-xs text-danger">{destError}</p>}
                  </div>
                )}
              </fieldset>
            )}
          </Step>
        </ol>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          {action}
          {unavailable ? (
            <span className="text-sm text-danger">{configError || `Post-quantum payments are not active on ${networkName} yet.`}</span>
          ) : !waitingText && phase !== 'confirmed' && (
            <span className="text-caption text-muted">{config ? `Step ${phase === 'idle' ? 1 : at < 5 ? 2 : 3} of 3 · ${networkName}` : 'Connecting…'}</span>
          )}
          {session && phase !== 'confirmed' && !busy && (
            <button type="button" onClick={reset} className="btn btn-md btn-ghost">Start over</button>
          )}
        </div>

      </div>

      <div className="relative row-start-2 lg:col-start-2 lg:row-start-1 lg:row-span-2">
        <div className="flex h-full flex-col rounded-2xl border border-cipher-border bg-cipher-card p-4 sm:p-6">
          <div className="flex items-center justify-between mb-2">
            <p className="type-label uppercase text-muted">Your key</p>
            <p className={`type-label uppercase ${treeStage === 'idle' ? 'text-muted' : pqText}`}>
              {treeStage === 'idle' ? 'Not grown' : treeStage === 'signing' ? 'Signing' : treeStage === 'confirmed' ? 'Confirmed' : treeStage === 'funded' ? 'Funded' : treeStage === 'signed' ? 'Signed' : 'Ready'}
            </p>
          </div>
          <div className="flex flex-1 items-center"><div className="mx-auto w-full max-w-[300px] lg:max-w-[360px]"><BonsaiTreeLive stage={treeStage} leaf={leaf} /></div></div>
          <div className="grid grid-cols-3 gap-2 mt-2">
            <Readout label="Keys" value={session ? '512' : '—'} />
            <Readout label="Built in" short="Built" value={session ? `${Math.max(1, Math.round(session.keyMs))} ms` : '—'} />
            <Readout label="Signature" short="Sig." value={`${(BONSAI_SIGNATURE_BYTES / 1000).toFixed(1)} KB`} accent={Boolean(sent)} />
          </div>
          <p className="mt-4 hidden sm:block text-caption text-muted leading-relaxed">
            The leaves are one-time keys and the root is your public key. A signature reveals one leaf and the hashes on its path to the root.
          </p>
        </div>
      </div>
    </div>
  );
}
