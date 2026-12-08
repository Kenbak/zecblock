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
    buildTransfer: (key: WasmKey, network: string, nu8Height: number, targetHeight: number, inputs: Array<[string, number, string]>, outputs: Array<[string, string]>, changeAddress?: string) => {
        hex: string;
        txid: string;
        fee: string;
        change: string;
        size: number;
        changeIndex: number;
    };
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
    fees: {
        oneToOneZat: string;
        oneToTwoZat: string;
    };
    faucet: {
        address: string;
        dripZat: string;
        balanceZat: string;
        coins: number;
        spendableCoins: number;
    };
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
export declare const BONSAI_SIGNATURE_BYTES = 7812;
export declare const BONSAI_PUBLIC_KEY_BYTES = 40;
/** A typical secp256k1 ECDSA signature today, DER-encoded, for comparison. */
export declare const ECDSA_SIGNATURE_BYTES = 72;
/**
 * Loads the WebAssembly module from `baseUrl` (a folder holding bonsai.js and
 * bonsai_bg.wasm). Loaded once per page.
 */
export declare function loadBonsai(baseUrl: string): Promise<BonsaiWasm>;
export declare class BonsaiApiError extends Error {
    readonly status: number;
    constructor(message: string, status: number);
}
export declare function getConfig(apiBase: string): Promise<ChainConfig>;
export declare function getCoins(apiBase: string, address: string): Promise<Coin[]>;
export declare function randomSeed(): Uint8Array;
export interface Session {
    address: string;
    publicKey: string;
    keyMs: number;
    /** Hex seed, for sessionStorage resume only. Never send it anywhere. */
    exportSeed(): string;
    key: WasmKey;
}
/** Makes a fresh key, or restores one from a hex seed saved by `exportSeed`. */
export declare function createSession(wasm: BonsaiWasm, network: string, seedHex?: string): Session;
export declare function requestCoins(apiBase: string, address: string): Promise<{
    txid: string;
    vout: number;
    valueZat: string;
}>;
/** Polls until the address has at least one confirmed coin. */
export declare function waitForCoins(apiBase: string, address: string, opts?: {
    signal?: AbortSignal;
    intervalMs?: number;
    timeoutMs?: number;
}): Promise<Coin[]>;
/**
 * Spends every coin of the session to `to` (default: back to the faucet),
 * paying the ZIP 317 fee from the amount. Signs in WebAssembly and
 * broadcasts through the API.
 */
export declare function signAndSend(wasm: BonsaiWasm, apiBase: string, config: ChainConfig, session: Session, coins: Coin[], to?: string): Promise<SentTransaction>;
/** Polls until the transaction is in a canonical block; returns its height. */
export declare function waitForConfirmation(apiBase: string, txid: string, opts?: {
    signal?: AbortSignal;
    intervalMs?: number;
    timeoutMs?: number;
}): Promise<number>;
/** "0.01" from "1000000". */
export declare function formatZat(zat: string | bigint, decimals?: number): string;
export {};
