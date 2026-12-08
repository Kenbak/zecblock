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
export const BONSAI_SIGNATURE_BYTES = 7_812;
export const BONSAI_PUBLIC_KEY_BYTES = 40;
/** A typical secp256k1 ECDSA signature today, DER-encoded, for comparison. */
export const ECDSA_SIGNATURE_BYTES = 72;
const ZERO = BigInt(0);
const COIN = BigInt(100_000_000);
let wasmPromise = null;
/**
 * Loads the WebAssembly module from `baseUrl` (a folder holding bonsai.js and
 * bonsai_bg.wasm). Loaded once per page.
 */
export function loadBonsai(baseUrl) {
    if (!wasmPromise) {
        const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
        // Built at runtime so bundlers leave the URL alone.
        const dynamicImport = new Function('u', 'return import(u)');
        wasmPromise = dynamicImport(new URL('bonsai.js', new URL(base, globalThis.location?.href)).href)
            .then(async (mod) => {
            const init = mod.default;
            await init({ module_or_path: new URL('bonsai_bg.wasm', new URL(base, globalThis.location?.href)) });
            return mod;
        })
            .catch((err) => {
            wasmPromise = null;
            throw err;
        });
    }
    return wasmPromise;
}
export class BonsaiApiError extends Error {
    status;
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}
async function api(apiBase, path, init) {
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
    if (!res.ok)
        throw new BonsaiApiError(body?.error || `Request failed (${res.status})`, res.status);
    return body;
}
export function getConfig(apiBase) {
    return api(apiBase, '/api/bonsai/config');
}
export async function getCoins(apiBase, address) {
    const body = await api(apiBase, `/api/bonsai/coins/${encodeURIComponent(address)}`);
    return body.coins;
}
export function randomSeed() {
    const seed = new Uint8Array(60);
    crypto.getRandomValues(seed);
    return seed;
}
const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => new Uint8Array(hex.match(/../g).map((h) => Number.parseInt(h, 16)));
/** Makes a fresh key, or restores one from a hex seed saved by `exportSeed`. */
export function createSession(wasm, network, seedHex) {
    const seed = seedHex && /^[0-9a-f]{120}$/i.test(seedHex) ? fromHex(seedHex) : randomSeed();
    const t0 = performance.now();
    const key = new wasm.BonsaiKey(seed, false);
    const keyMs = performance.now() - t0;
    const hex = toHex(seed);
    seed.fill(0);
    return { address: key.address(network), publicKey: key.publicKey(), keyMs, exportSeed: () => hex, key };
}
export function requestCoins(apiBase, address) {
    return api(apiBase, '/api/bonsai/faucet', { method: 'POST', body: JSON.stringify({ address }) });
}
const wait = (ms, signal) => new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});
/** Polls until the address has at least one confirmed coin. */
export async function waitForCoins(apiBase, address, opts = {}) {
    const deadline = Date.now() + (opts.timeoutMs ?? 5 * 60_000);
    for (;;) {
        const coins = await getCoins(apiBase, address).catch(() => []);
        if (coins.length)
            return coins;
        if (Date.now() > deadline)
            throw new Error('No block has confirmed the coins yet. Try again in a minute.');
        await wait(opts.intervalMs ?? 3_000, opts.signal);
    }
}
/**
 * Spends every coin of the session to `to` (default: back to the faucet),
 * paying the ZIP 317 fee from the amount. Signs in WebAssembly and
 * broadcasts through the API.
 */
export async function signAndSend(wasm, apiBase, config, session, coins, to) {
    const dest = wasm.canonicalAddress((to || config.faucet.address).trim(), config.network);
    const total = coins.reduce((s, c) => s + BigInt(c.valueZat), ZERO);
    const fee = BigInt(wasm.transferFee(coins.length, 1, config.network, config.nu8Height));
    if (total <= fee)
        throw new Error('These coins are too small to pay the fee.');
    const amount = total - fee;
    const fresh = await getConfig(apiBase).catch(() => config);
    const t0 = performance.now();
    const tx = wasm.buildTransfer(session.key, config.network, config.nu8Height, fresh.tipHeight + 1, coins.map((c) => [c.txid, c.vout, c.valueZat]), [[dest, amount.toString()]]);
    const signMs = performance.now() - t0;
    const sent = await api(apiBase, '/api/tx/broadcast', { method: 'POST', body: JSON.stringify({ rawTx: tx.hex }) });
    if (sent.txid && sent.txid !== tx.txid)
        throw new Error('The node returned a different transaction id.');
    return {
        txid: tx.txid, size: tx.size, feeZat: tx.fee, amountZat: amount.toString(), to: dest, signMs,
        signatureBytes: coins.length * BONSAI_SIGNATURE_BYTES,
    };
}
/** Polls until the transaction is in a canonical block; returns its height. */
export async function waitForConfirmation(apiBase, txid, opts = {}) {
    const deadline = Date.now() + (opts.timeoutMs ?? 5 * 60_000);
    for (;;) {
        const status = await api(apiBase, `/api/bonsai/tx/${txid}`).catch(() => null);
        if (status?.confirmed && status.height)
            return status.height;
        if (Date.now() > deadline)
            throw new Error('Still waiting for a block. The transaction was sent.');
        await wait(opts.intervalMs ?? 3_000, opts.signal);
    }
}
/** "0.01" from "1000000". */
export function formatZat(zat, decimals = 8) {
    const v = BigInt(zat);
    const whole = v / COIN;
    const frac = (v % COIN).toString().padStart(8, '0').slice(0, decimals).replace(/0+$/, '');
    return frac ? `${whole}.${frac}` : whole.toString();
}
