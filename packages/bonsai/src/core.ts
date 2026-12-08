/**
 * Try-a-post-quantum-transaction flow, without UI.
 *
 * 1. `createSession` makes a fresh Bonsai key in WebAssembly memory.
 * 2. `requestCoins` asks the ZecBlock faucet for test coins; `waitForCoins`
 *    polls until they are confirmed.
 * 3. `signAndSend` builds and signs a v7 transaction in the browser and
 *    broadcasts it; `waitForConfirmation` polls until it is in a block.
 *
 * Only the API at `apiBase` is contacted. The key's seed is random bytes from
 * `crypto.getRandomValues`; it can be kept in sessionStorage so a reload can
 * resume (see `exportSeed`). Amounts are integer zatoshis as decimal strings.
 */

export interface BonsaiWasm {
  BonsaiKey: new (seed: Uint8Array, custody: boolean) => WasmKey;
  buildTransfer: (
    key: WasmKey, network: string, nu8Height: number, targetHeight: number,
    inputs: Array<[string, number, string]>, outputs: Array<[string, string]>, changeAddress?: string,
  ) => { hex: string; txid: string; fee: string; change: string; size: number; changeIndex: number };
  canonicalAddress: (address: string, network: string) => string;
  transferFee: (inputs: number, outputs: number, network: string, nu8Height: number) => bigint | number;
}

interface WasmKey {
  publicKey(): string;
  commitment(): string;
  address(network: string): string;
  free?(): void;
}

export interface ChainConfig {
  network: 'test' | 'regtest' | 'main';
  nu8Height: number;
  tipHeight: number;
  active: boolean;
  fees: { oneToOneZat: string; oneToTwoZat: string };
  faucet: { address: string; dripZat: string; balanceZat: string; coins: number; spendableCoins: number };
}

export interface Coin {
  txid: string;
  vout: number;
  valueZat: string;
  height: number;
}

export interface SentTransaction {
  txid: string;
  size: number;
  feeZat: string;
  amountZat: string;
  to: string;
  signMs: number;
  /** Bytes of the Bonsai signatures in the transaction. */
  signatureBytes: number;
}

export const BONSAI_SIGNATURE_BYTES = 7_812;
export const BONSAI_PUBLIC_KEY_BYTES = 40;
/** A typical secp256k1 ECDSA signature today, DER-encoded, for comparison. */
export const ECDSA_SIGNATURE_BYTES = 72;

const ZERO = BigInt(0);
const COIN = BigInt(100_000_000);

let wasmPromise: Promise<BonsaiWasm> | null = null;

/**
 * Loads the WebAssembly module from `baseUrl` (a folder holding bonsai.js and
 * bonsai_bg.wasm). Loaded once per page.
 */
export function loadBonsai(baseUrl: string): Promise<BonsaiWasm> {
  if (!wasmPromise) {
    const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    // Built at runtime so bundlers leave the URL alone.
    const dynamicImport = new Function('u', 'return import(u)') as (u: string) => Promise<Record<string, unknown>>;
    wasmPromise = dynamicImport(new URL('bonsai.js', new URL(base, globalThis.location?.href)).href)
      .then(async (mod) => {
        const init = mod.default as (opts: { module_or_path: string | URL }) => Promise<unknown>;
        await init({ module_or_path: new URL('bonsai_bg.wasm', new URL(base, globalThis.location?.href)) });
        return mod as unknown as BonsaiWasm;
      })
      .catch((err) => {
        wasmPromise = null;
        throw err;
      });
  }
  return wasmPromise;
}

export class BonsaiApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function api<T>(apiBase: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${apiBase.replace(/\/$/, '')}${path}`, {
    // Status polls must reach the server: list responses carry shared-cache
    // headers that would let a browser answer from a stale copy.
    cache: 'no-store',
    ...init,
    // Only requests with a body declare JSON: on a GET the header would make
    // every cross-site call (the embed) pay for a CORS preflight.
    headers: init?.body ? { 'content-type': 'application/json', ...(init?.headers || {}) } : init?.headers,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new BonsaiApiError(body?.error || `Request failed (${res.status})`, res.status);
  return body as T;
}

export function getConfig(apiBase: string): Promise<ChainConfig> {
  return api<ChainConfig>(apiBase, '/api/bonsai/config');
}

export async function getCoins(apiBase: string, address: string): Promise<Coin[]> {
  const body = await api<{ coins: Coin[] }>(apiBase, `/api/bonsai/coins/${encodeURIComponent(address)}`);
  return body.coins;
}

export function randomSeed(): Uint8Array {
  const seed = new Uint8Array(60);
  crypto.getRandomValues(seed);
  return seed;
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex: string) => new Uint8Array(hex.match(/../g)!.map((h) => Number.parseInt(h, 16)));

export interface Session {
  address: string;
  publicKey: string;
  keyMs: number;
  /** Hex seed, for sessionStorage resume only. Never send it anywhere. */
  exportSeed(): string;
  key: WasmKey;
}

/** Makes a fresh key, or restores one from a hex seed saved by `exportSeed`. */
export function createSession(wasm: BonsaiWasm, network: string, seedHex?: string): Session {
  const seed = seedHex && /^[0-9a-f]{120}$/i.test(seedHex) ? fromHex(seedHex) : randomSeed();
  const t0 = performance.now();
  const key = new wasm.BonsaiKey(seed, false);
  const keyMs = performance.now() - t0;
  const hex = toHex(seed);
  seed.fill(0);
  return { address: key.address(network), publicKey: key.publicKey(), keyMs, exportSeed: () => hex, key };
}

export function requestCoins(apiBase: string, address: string): Promise<{ txid: string; vout: number; valueZat: string }> {
  return api(apiBase, '/api/bonsai/faucet', { method: 'POST', body: JSON.stringify({ address }) });
}

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});

/** Polls until the address has at least one confirmed coin. */
export async function waitForCoins(apiBase: string, address: string, opts: { signal?: AbortSignal; intervalMs?: number; timeoutMs?: number } = {}): Promise<Coin[]> {
  const deadline = Date.now() + (opts.timeoutMs ?? 5 * 60_000);
  for (;;) {
    const coins = await getCoins(apiBase, address).catch(() => [] as Coin[]);
    if (coins.length) return coins;
    if (Date.now() > deadline) throw new Error('No block has confirmed the coins yet. Try again in a minute.');
    await wait(opts.intervalMs ?? 3_000, opts.signal);
  }
}

/**
 * Spends every coin of the session to `to` (default: back to the faucet),
 * paying the ZIP 317 fee from the amount. Signs in WebAssembly and
 * broadcasts through the API.
 */
export async function signAndSend(
  wasm: BonsaiWasm, apiBase: string, config: ChainConfig, session: Session, coins: Coin[], to?: string,
): Promise<SentTransaction> {
  const dest = wasm.canonicalAddress((to || config.faucet.address).trim(), config.network);
  const total = coins.reduce((s, c) => s + BigInt(c.valueZat), ZERO);
  const fee = BigInt(wasm.transferFee(coins.length, 1, config.network, config.nu8Height));
  if (total <= fee) throw new Error('These coins are too small to pay the fee.');
  const amount = total - fee;
  const fresh = await getConfig(apiBase).catch(() => config);
  const t0 = performance.now();
  const tx = wasm.buildTransfer(
    session.key, config.network, config.nu8Height, fresh.tipHeight + 1,
    coins.map((c) => [c.txid, c.vout, c.valueZat] as [string, number, string]),
    [[dest, amount.toString()]],
  );
  const signMs = performance.now() - t0;
  const sent = await api<{ txid: string }>(apiBase, '/api/tx/broadcast', { method: 'POST', body: JSON.stringify({ rawTx: tx.hex }) });
  if (sent.txid && sent.txid !== tx.txid) throw new Error('The node returned a different transaction id.');
  return {
    txid: tx.txid, size: tx.size, feeZat: tx.fee, amountZat: amount.toString(), to: dest, signMs,
    signatureBytes: coins.length * BONSAI_SIGNATURE_BYTES,
  };
}

/** Polls until the transaction is in a canonical block; returns its height. */
export async function waitForConfirmation(apiBase: string, txid: string, opts: { signal?: AbortSignal; intervalMs?: number; timeoutMs?: number } = {}): Promise<number> {
  const deadline = Date.now() + (opts.timeoutMs ?? 5 * 60_000);
  for (;;) {
    const status = await api<{ confirmed: boolean; height: number | null }>(apiBase, `/api/bonsai/tx/${txid}`).catch(() => null);
    if (status?.confirmed && status.height) return status.height;
    if (Date.now() > deadline) throw new Error('Still waiting for a block. The transaction was sent.');
    await wait(opts.intervalMs ?? 3_000, opts.signal);
  }
}

/** "0.01" from "1000000". */
export function formatZat(zat: string | bigint, decimals = 8): string {
  const v = BigInt(zat);
  const whole = v / COIN;
  const frac = (v % COIN).toString().padStart(8, '0').slice(0, decimals).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}
