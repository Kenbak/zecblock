import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Card, CardBody } from '@/components/ui/Card';
import { TxLoadingSkeleton } from '@/app/tx/[txid]/components/TxLoadingSkeleton';
import { transformExpressTxData } from '@/app/tx/[txid]/components/transform-tx-data';
import type { TransactionData } from '@/app/tx/[txid]/components/types';
import { TransactionView } from './TransactionView';
import type { PartialView, PrivateRecord } from './TransactionView';
import { BlockView } from './BlockView';
import { AddressView } from './AddressView';
import type { PrivateAddress } from './AddressView';
import type { BlockPartial, PrivateBlock } from './BlockView';
import { HomeFeeds, type Feed } from './HomeFeeds';
import { PrivacyReceipt, type Receipt } from './PrivacyReceipt';
import { HISTORICAL_UPGRADES } from '@/lib/upgrade-history-data';

type Manifest = {
  schema?: string;
  publicationId?: string;
  snapshot?: { height: number; hash: string; publishedAt: string };
  sourceSummary?: { recordCount?: number };
  blocks?: boolean;
  addresses?: boolean;
};
type Measurements = { totalMs: number; [key: string]: number };
/** A transaction our node received that no block holds, as of block `through`. */
type Expiry = { height: number; through: number; expired: boolean };
type View =
  | { kind: 'home' }
  | { kind: 'loading'; txid: string }
  | { kind: 'result'; record: PrivateRecord; data: TransactionData; partial: PartialView | null }
  | { kind: 'block'; block: PrivateBlock; partial: BlockPartial | null }
  | { kind: 'address'; address: PrivateAddress }
  | { kind: 'notfound'; txid: string; height: number | null; missing: keyof typeof NOT_FOUND; expiry: Expiry | null }
  | { kind: 'error'; message: string };

const TXID = /^[a-f\d]{64}$/i;
const HEIGHT = /^\d{1,10}$/;
// A 64-hex search looks up both a transaction and a block hash.
// Without the block table, only the transaction was looked up.
const NOT_FOUND = { transaction: 'Transaction Not Found', address: 'Address Not Found', block: 'Block Not Found', any: 'Transaction or Block Not Found' } as const;
// The private tables hold confirmed records only, so a miss on a transaction
// ID says nothing about one that is still pending or was never broadcast.
function notFoundText(missing: keyof typeof NOT_FOUND, height: number | null): string {
  const through = height ? ` through block #${height.toLocaleString()}` : '';
  if (missing === 'any' || missing === 'transaction') return `No confirmed transaction${missing === 'any' ? ' or block' : ''} found${through}. Pending or unbroadcast transactions aren't included.`;
  return missing === 'address' ? `No confirmed activity found for this address${through}.` : `No block at this height${through}.`;
}
function expiryText({ height, through, expired }: Expiry): string {
  const by = `block #${height.toLocaleString()}`;
  return expired
    ? `This transaction reached our node but wasn't included in a block before it expired at ${by}. It can no longer confirm on the current chain.`
    : `This transaction reached our node, but it wasn't in a block as of block #${through.toLocaleString()}. It expires if it isn't in a block by ${by}.`;
}
const FRAGMENT = /^#(tx|block|address)=([a-f\d]{64}|\d{1,10}|t[13][1-9A-HJ-NP-Za-km-z]{33}|tu1[02-9ac-hj-np-z]{20,120})$/i;
const ADDRESS = /^(?:t[13][1-9A-HJ-NP-Za-km-z]{33}|tu1[02-9ac-hj-np-z]{20,120})$/;
// t1/t3 addresses are case-sensitive base58; post-quantum tu1 addresses are
// bech32m, so they are searched in lower case.
const asAddress = (text: string) => /^t[13]/.test(text) ? text : text.toLowerCase();

// The same kind of examples as the public search bar: the Ironwood
// activation block, a transaction and a transparent address. Each starts a
// private lookup like any other search.
const IRONWOOD_HEIGHT = HISTORICAL_UPGRADES.find(upgrade => upgrade.id === 'nu63')!.heights.mainnet;
const EXAMPLES = [
  { label: `Block #${IRONWOOD_HEIGHT}`, term: String(IRONWOOD_HEIGHT) },
  { label: 'Transaction', term: '84dcfb4394c4420eed9de74444a875d4b8a2576e664d6a7ef9765458e96826d9' },
  { label: 't-address', term: 't1KfwsnwJeNRVjQGBDZhwKskpQbih2qx5Ua' },
];

function fullRecord(value: unknown): PrivateRecord | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as PrivateRecord;
  if (record.schema !== 'zecblock-private-tx-record-v1' || record.found !== true || record.network !== 'mainnet'
      || !TXID.test(record.txid) || !record.detail
      || (record.raw !== null && (!record.raw || typeof record.raw.hex !== 'string' || !record.raw.decoded))
      || !record.snapshot || !Number.isSafeInteger(record.snapshot.height)
      || typeof record.snapshot.publishedAt !== 'string' || !record.coverage) return null;
  return record;
}

function toTransaction(record: PrivateRecord): TransactionData | null {
  try {
    // API BIGINTs are decimal strings; the shared components expect a number height.
    const raw = record.detail.blockHeight;
    const blockHeight = typeof raw === 'number' ? raw : typeof raw === 'string' && /^(0|[1-9]\d*)$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(blockHeight) || blockHeight < 0) return null;
    const data = transformExpressTxData({ ...record.detail, blockHeight });
    if (data.txid !== record.txid || !Number.isFinite(data.timestamp) || !Array.isArray(data.inputs) || !Array.isArray(data.outputs)) return null;
    return data;
  } catch { return null; }
}

function BrandLogo() {
  return <span className="brand-logo" role="img" aria-label="ZecBlock">
    <img className="brand-logo-on-dark" src="/brand/zecblock-logotype.png" alt="ZecBlock" width={422} height={98} />
    <img className="brand-logo-on-light" src="/brand/zecblock-logotype-light.png" alt="ZecBlock" width={422} height={98} />
  </span>;
}

function ThemeToggle() {
  const [light, setLight] = useState(() => document.documentElement.classList.contains('light'));
  function toggle() {
    const next = light ? 'dark' : 'light';
    document.documentElement.classList.remove('light', 'dark');
    document.documentElement.classList.add(next);
    try { localStorage.setItem('theme', next); localStorage.setItem('theme-user-set', '1'); } catch { /* storage blocked */ }
    setLight(!light);
  }
  return <button type="button" onClick={toggle} className="relative p-1.5 rounded-lg theme-toggle-btn hover:opacity-80 transition duration-200 group" aria-label={`Switch to ${light ? 'dark' : 'light'} mode`} title={`Switch to ${light ? 'dark' : 'light'} mode`}>
    <svg className="w-4 h-4 text-muted group-hover:text-primary transition-colors duration-150" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      {light
        ? <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
        : <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />}
    </svg>
  </button>;
}

const LockIcon = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4m-2 0h12a1 1 0 011 1v8a1 1 0 01-1 1H6a1 1 0 01-1-1v-8a1 1 0 011-1z" /></svg>;

function SearchForm({ hero, idSuffix = '', placeholder, value, onChange, onSubmit, disabled, inputRef }: {
  hero: boolean; idSuffix?: string; placeholder: string; value: string; onChange: (value: string) => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  disabled: boolean; inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const common = {
    ref: inputRef, value, disabled, type: 'text', name: 'private-record', autoComplete: 'off', spellCheck: false, autoCapitalize: 'off', maxLength: 64, 
    'aria-label': 'Transaction ID', onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value),
  } as const;
  if (!hero) return <form onSubmit={onSubmit} className="w-full" autoComplete="off" role="search">
    <div className="relative">
      <div className="absolute left-3 top-1/2 -translate-y-1/2 text-cipher-gold font-mono text-xs">{'>'}</div>
      <input {...common} id={`txid-compact${idSuffix ? `-${idSuffix}` : ''}`} placeholder={placeholder} className="w-full pl-7 pr-3 py-2 text-xs font-mono search-input" />
    </div>
  </form>;
  return <form id="lookup-form" onSubmit={onSubmit} className="max-w-3xl mr-auto relative z-50" autoComplete="off" role="search">
    <div className="relative">
      <div className="absolute left-4 sm:left-5 top-1/2 -translate-y-1/2 text-cipher-gold font-mono text-lg sm:text-xl font-semibold">{'>'}</div>
      <input {...common} id="txid" placeholder={placeholder} className="w-full pl-10 sm:pl-12 pr-14 py-3 sm:py-3.5 text-data sm:text-sm font-mono search-input-hero border rounded-md text-primary placeholder:text-muted transition duration-300 border-cipher-border hover:border-cipher-gold/50 focus:border-cipher-gold focus:outline-none" />
      <button type="submit" id="lookup-button" aria-label="Search privately" disabled={disabled} className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-lg text-primary border border-cipher-border hover:border-cipher-gold/50 hover:bg-cipher-hover transition duration-150 disabled:opacity-50">
        <svg className="w-4 h-4 sm:w-[18px] sm:h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" /></svg>
      </button>
    </div>
  </form>;
}

export function App() {
  const workerRef = useRef<Worker | null>(null);
  const requestRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const editedRef = useRef(false);
  const [query, setQuery] = useState('');
  const [ready, setReady] = useState(false);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [view, setView] = useState<View>({ kind: 'home' });
  const [inputError, setInputError] = useState('');
  const [loadingFull, setLoadingFull] = useState(false);
  const [measurements, setMeasurements] = useState<Measurements | null>(null);
  const [feed, setFeed] = useState<Feed | null>(null);
  // Search terms stay in the page; the worker's receipt carries only sizes.
  const termsRef = useRef(new Map<number, string>());
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const viewRef = useRef(view);
  viewRef.current = view;

  function start(term: string) {
    setView({ kind: 'loading', txid: term });
    setMeasurements(null);
    termsRef.current.set(++requestRef.current, term);
    workerRef.current?.postMessage({ type: 'lookup', requestId: requestRef.current, query: term });
    window.scrollTo({ top: 0 });
  }

  // In-page links (#tx=…, #block=…) open privately, then leave history clean.
  function openFragment(): boolean {
    const match = FRAGMENT.exec(window.location.hash);
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    if (!match) return false;
    const term = match[1].toLowerCase() === 'address' ? asAddress(match[2]) : match[2].toLowerCase();
    setQuery(term);
    start(term);
    return true;
  }

  useEffect(() => {
    const workerUrl = document.querySelector<HTMLMetaElement>('meta[name="private-worker"]')?.content || '/worker.js';
    const worker = new Worker(workerUrl, { type: 'module' });
    let fragmentHandled = false;
    workerRef.current = worker;
    worker.addEventListener('message', ({ data }) => {
      if (data.type === 'ready') {
        setReady(true);
        setManifest(data.manifest ?? null);
        if (!fragmentHandled) {
          fragmentHandled = true;
          // The fragment never reaches a server; drop it from history too.
          if (!editedRef.current) openFragment();
          else if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
        }
        return;
      }
      if (data.type === 'feed') { setFeed(data.feed ?? null); return; }
      if (data.type === 'tip') { setManifest(data.manifest ?? null); return; }
      if (data.type === 'publication-warning') return;
      if (data.type === 'receipt') {
        const term = termsRef.current.get(data.requestId);
        termsRef.current.delete(data.requestId);
        if (term) setReceipts(list => [...list.slice(-19), { ...data, term }]);
        return;
      }
      if (data.requestId !== undefined && data.requestId !== requestRef.current) return;
      // A short haptic tick when a private lookup has decrypted (phones that
      // support it, after the visitor has interacted with the page).
      if (data.type === 'result' || data.type === 'block' || data.type === 'address') {
        try { navigator.vibrate?.(12); } catch { /* not supported */ }
      }
      if (data.type === 'result') {
        setLoadingFull(false);
        const record = fullRecord(data.result?.record ?? data.result);
        const transaction = record && toTransaction(record);
        if (!record || !transaction) { setView({ kind: 'error', message: 'This transaction could not be decoded safely.' }); return; }
        setView({ kind: 'result', record, data: transaction, partial: data.partial ?? null });
        setMeasurements(data.measurements ?? null);
      } else if (data.type === 'block') {
        setLoadingFull(false);
        if (!data.block || !Array.isArray(data.block.transactions)) { setView({ kind: 'error', message: 'This block could not be decoded safely.' }); return; }
        setView({ kind: 'block', block: data.block, partial: data.partial ?? null });
        setMeasurements(data.measurements ?? null);
      } else if (data.type === 'address') {
        setLoadingFull(false);
        if (!data.address || !Array.isArray(data.address.transactions)) { setView({ kind: 'error', message: 'This address could not be decoded safely.' }); return; }
        setView({ kind: 'address', address: data.address });
        setMeasurements(data.measurements ?? null);
      } else if (data.type === 'notfound') {
        const current = viewRef.current;
        setView({ kind: 'notfound', txid: current.kind === 'loading' ? current.txid : '', height: Number.isSafeInteger(data.snapshotHeight) ? data.snapshotHeight : null, missing: data.kind === 'address' || data.kind === 'block' || data.kind === 'transaction' ? data.kind : 'any', expiry: data.expiry ?? null });
      } else if (data.type === 'error') {
        setLoadingFull(false);
        setView({ kind: 'error', message: typeof data.message === 'string' ? data.message : 'The private lookup could not complete.' });
      }
    });
    worker.addEventListener('error', event => {
      event.preventDefault();
      setReady(false);
      setView({ kind: 'error', message: 'The private client stopped. Reload the page to restart it.' });
    });
    worker.postMessage({ type: 'initialize' });
    const onHash = () => { if (workerRef.current) openFragment(); };
    window.addEventListener('hashchange', onHash);
    return () => { window.removeEventListener('hashchange', onHash); workerRef.current = null; worker.terminate(); };
  }, []);

  const busy = view.kind === 'loading' || loadingFull;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busy) return;
    const raw = query.trim();
    const term = ADDRESS.test(asAddress(raw)) ? asAddress(raw) : raw.toLowerCase();
    const blocksOn = Boolean(manifest?.blocks);
    const addressesOn = Boolean(manifest?.addresses);
    if (!TXID.test(term) && !(blocksOn && HEIGHT.test(term)) && !(addressesOn && ADDRESS.test(term))) {
      setInputError(addressesOn ? 'Enter a transaction ID, block hash, block height or t-address.' : blocksOn ? 'Enter a transaction ID, block hash or block height.' : 'Enter a 64-character transaction ID.');
      return;
    }
    setInputError('');
    start(term);
  }

  function loadFull() {
    if (!ready || busy || (view.kind !== 'result' && view.kind !== 'block') || !view.partial) return;
    setLoadingFull(true);
    workerRef.current?.postMessage({ type: 'loadFull', requestId: requestRef.current });
  }

  function loadMore() {
    if (!ready || busy || view.kind !== 'address') return;
    setLoadingFull(true);
    workerRef.current?.postMessage({ type: 'loadMore', requestId: requestRef.current });
  }

  function home() {
    if (busy) return;
    setView({ kind: 'home' }); setQuery(''); setInputError(''); setMeasurements(null);
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  const onQuery = (value: string) => {
    editedRef.current = true; setQuery(value); setInputError('');
    // Encrypt ahead in the worker once the ID is complete; nothing is sent until submit.
    const txid = value.trim().toLowerCase();
    if (ready && TXID.test(txid)) workerRef.current?.postMessage({ type: 'prepare', txid });
  };
  const height = manifest?.snapshot?.height;
  const placeholder = manifest?.addresses ? 'Search a transaction, block or t-address' : manifest?.blocks ? 'Search a transaction, block hash or height' : 'Search a transaction ID...';
  const count = manifest?.sourceSummary?.recordCount;

  return <>
    <nav aria-label="Main navigation" className="navbar-container backdrop-blur-xl sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16 gap-3">
          <a href="/" onClick={event => { event.preventDefault(); home(); }} className="shrink-0 py-2 flex items-center gap-2.5" aria-label="ZecBlock Private home">
            <BrandLogo />
            <span className="private-pill"><LockIcon className="w-3 h-3" />Private</span>
          </a>
          {view.kind !== 'home' && <div className="hidden md:block flex-1 max-w-md ml-auto">
            <SearchForm hero={false} placeholder={placeholder} value={query} onChange={onQuery} onSubmit={submit} disabled={!ready || busy} />
          </div>}
          <div className={`flex items-center gap-2 ${view.kind === 'home' ? 'ml-auto' : ''}`}>
            <ThemeToggle />
          </div>
        </div>
        {view.kind !== 'home' && <div className="md:hidden pb-3">
          <SearchForm hero={false} idSuffix="mobile" placeholder={placeholder} value={query} onChange={onQuery} onSubmit={submit} disabled={!ready || busy} />
        </div>}
      </div>
    </nav>

    <main id="main-content" className="private-main">
      {view.kind === 'home' && <div className="home-page"><section className="home-hero-band">
        <div className="home-hero relative z-30 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="home-introduction">
            <h1 className="text-primary">The Zcash Private Explorer</h1>
            <p className="home-hero-intro text-secondary">Look up any Zcash transaction, block or address without revealing which one. Your search is encrypted in your browser, so not even ZecBlock can see it.</p>
          </div>
          <div className="home-command">
            <SearchForm hero placeholder={placeholder} value={query} onChange={onQuery} onSubmit={submit} disabled={!ready || busy} inputRef={inputRef} />
            <div className="search-examples mt-2 sm:mt-2.5 flex flex-wrap gap-1.5 sm:gap-2 items-center">
              <span className="text-caption text-muted font-mono uppercase tracking-wider">Try:</span>
              {EXAMPLES.map(example => <button key={example.term} type="button" className="example-tag example-tag-default" disabled={!ready || busy} onClick={() => { onQuery(example.term); start(example.term); }}>{example.label}</button>)}
            </div>
            {inputError && <p className="text-xs text-danger mt-3" id="lookup-error" role="alert">{inputError}</p>}
            <p className="private-status" id="runtime-status" role="status" aria-live="polite">
              <span className={`private-dot ${ready ? 'ready' : ''}`} aria-hidden="true" />
              {ready
                ? <>Mainnet{count ? ` · ${count.toLocaleString()} transactions` : ''}{height ? ` · up to block ${height.toLocaleString()}` : ''}</>
                : 'Preparing private search…'}
            </p>
          </div>
        </div>
      </section>
      <HomeFeeds feed={feed} />
      </div>}

      {view.kind === 'loading' && <div aria-busy="true">
        <p className="sr-only" role="status">Searching privately</p>
        <TxLoadingSkeleton />
      </div>}

      {view.kind === 'address' && <AddressView address={view.address} loadingMore={loadingFull} onLoadMore={loadMore} />}

      {view.kind === 'block' && <BlockView key={String(view.block.height)} block={view.block} partial={view.partial} loadingFull={loadingFull} onLoadFull={loadFull} />}

      {view.kind === 'result' && <TransactionView key={`${view.record.publicationId}:${view.record.txid}`} record={view.record} data={view.data} partial={view.partial} loadingFull={loadingFull} onLoadFull={loadFull} />}

      {(view.kind === 'notfound' || view.kind === 'error') && <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-12 animate-fade-in">
        <Card role="alert"><CardBody><div className="text-center py-12">
          <div className="w-14 h-14 mx-auto mb-5 rounded-xl bg-cipher-surface border border-white/[0.04] flex items-center justify-center">
            <svg className="w-7 h-7 text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
          </div>
          <h1 className="text-lg font-semibold text-primary mb-2">{view.kind === 'error' ? 'Lookup Failed' : view.expiry ? (view.expiry.expired ? 'Transaction Expired' : 'Not Confirmed Yet') : NOT_FOUND[view.missing]}</h1>
          <p className="text-sm text-secondary mb-6 max-w-md mx-auto" id="lookup-error">{view.kind === 'error' ? view.message : view.expiry ? expiryText(view.expiry) : notFoundText(view.missing, view.height)}</p>
          {view.kind === 'notfound' && (view.missing === 'any' || view.missing === 'transaction') && <p className="text-sm text-primary mb-6 max-w-md mx-auto">Check the transaction ID and your wallet&apos;s send status before sending again.</p>}
          {view.kind === 'notfound' && view.txid && <p className="text-xs font-mono text-muted break-all max-w-xl mx-auto mb-6">{view.txid}</p>}
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
            {/* The same private lookup again, from the term held in this page. */}
            {view.kind === 'notfound' && view.txid && <button type="button" onClick={() => start(view.txid)} className="btn btn-md btn-primary">Check again</button>}
            <button type="button" onClick={home} className="text-cipher-gold hover:text-cipher-yellow transition-colors font-mono text-sm">&larr; New search</button>
          </div>
        </div></CardBody></Card>
      </div>}
    </main>

    <footer className="private-footer">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <span className="inline-flex items-center gap-1.5"><LockIcon />Searches are private by design{measurements ? <span id="metrics" className="text-muted"> · {(measurements.totalMs / 1000).toFixed(2)} s</span> : null}</span>
        <span>{height ? `Up to block ${height.toLocaleString()}` : ''}</span>
        <a href="https://zecblock.com" rel="noopener noreferrer" className="hover:text-primary transition-colors">zecblock.com</a>
      </div>
    </footer>
    {['result', 'block', 'address', 'notfound'].includes(view.kind) && <PrivacyReceipt receipts={receipts} />}
  </>;
}
