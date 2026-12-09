/* tslint:disable */
/* eslint-disable */

/**
 * A Bonsai signing key. The seed never leaves WebAssembly memory once it is passed in.
 */
export class BonsaiKey {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * The key's address (`tu1…`, `tutest1…`, `turegtest1…`).
     */
    address(network: string): string;
    /**
     * The 32-byte commitment that outputs paying this key carry, hex.
     */
    commitment(): string;
    /**
     * Builds a key from a 60-byte seed: a 40-byte secret, then a 20-byte public seed.
     * Callers pass fresh random bytes (`crypto.getRandomValues`). `custody` builds the
     * long-lived key type (2^28 signatures) instead of the regular one (2^21).
     */
    constructor(seed: Uint8Array | number[], custody: boolean);
    /**
     * The 40-byte public key, hex.
     */
    publicKey(): string;
}

/**
 * A built, signed transaction.
 */
export class BuiltTransaction {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Index of the change output among the transaction's outputs, or -1 without change.
     */
    changeIndex: number;
    /**
     * Change paid back to `change_address`, in zatoshis, as a decimal string.
     */
    change: string;
    /**
     * Fee in zatoshis, as a decimal string.
     */
    fee: string;
    /**
     * Raw transaction, hex.
     */
    hex: string;
    /**
     * Size in bytes.
     */
    size: number;
    /**
     * Transaction id, hex in display order.
     */
    txid: string;
}

/**
 * Spends Bonsai coins of `key` and pays Bonsai addresses.
 *
 * `inputs` holds `[txid, vout, valueZat]` for confirmed unspent outputs that pay `key`
 * (txid in display order). `outputs` holds `[address, valueZat]`. Value beyond the
 * outputs and the ZIP 317 fee goes to `change_address` when given; without one there
 * must be none left over. Values are integer zatoshis (strings or safe integers).
 * `target_height` is the next block's height and `nu8_height` the chain's NU8 height.
 */
export function buildTransfer(key: BonsaiKey, network: string, nu8_height: number, target_height: number, inputs: any, outputs: any, change_address?: string | null): BuiltTransaction;

/**
 * Checks a Bonsai address for `network` and returns its canonical spelling.
 */
export function canonicalAddress(address: string, network: string): string;

/**
 * The ZIP 317 fee, in zatoshis, of a transfer that spends `inputs` coins of one Bonsai
 * key to `outputs` Bonsai outputs.
 */
export function transferFee(inputs: number, outputs: number, network: string, nu8_height: number): bigint;

/**
 * Parses a raw transaction and checks its v7 rules and every post-quantum signature,
 * given the coins it spends as `[txid, vout, valueZat]` (the same shape as
 * `buildTransfer`), all of which pay `owner_address`. Returns the txid. Used by tests and
 * by servers before they broadcast.
 */
export function verifyTransfer(tx_hex: string, network: string, owner_address: string, inputs: any): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_bonsaikey_free: (a: number, b: number) => void;
    readonly __wbg_builttransaction_free: (a: number, b: number) => void;
    readonly __wbg_get_builttransaction_change: (a: number) => [number, number];
    readonly __wbg_get_builttransaction_changeIndex: (a: number) => number;
    readonly __wbg_get_builttransaction_fee: (a: number) => [number, number];
    readonly __wbg_get_builttransaction_hex: (a: number) => [number, number];
    readonly __wbg_get_builttransaction_size: (a: number) => number;
    readonly __wbg_get_builttransaction_txid: (a: number) => [number, number];
    readonly __wbg_set_builttransaction_change: (a: number, b: number, c: number) => void;
    readonly __wbg_set_builttransaction_changeIndex: (a: number, b: number) => void;
    readonly __wbg_set_builttransaction_fee: (a: number, b: number, c: number) => void;
    readonly __wbg_set_builttransaction_hex: (a: number, b: number, c: number) => void;
    readonly __wbg_set_builttransaction_size: (a: number, b: number) => void;
    readonly __wbg_set_builttransaction_txid: (a: number, b: number, c: number) => void;
    readonly bonsaikey_address: (a: number, b: number, c: number) => [number, number, number, number];
    readonly bonsaikey_commitment: (a: number) => [number, number];
    readonly bonsaikey_new: (a: number, b: number, c: number) => [number, number, number];
    readonly bonsaikey_publicKey: (a: number) => [number, number];
    readonly buildTransfer: (a: number, b: number, c: number, d: number, e: number, f: any, g: any, h: number, i: number) => [number, number, number];
    readonly canonicalAddress: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly transferFee: (a: number, b: number, c: number, d: number, e: number) => [bigint, number, number];
    readonly verifyTransfer: (a: number, b: number, c: number, d: number, e: number, f: number, g: any) => [number, number, number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
