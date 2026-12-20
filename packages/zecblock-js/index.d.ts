export declare const BASE_URLS: { mainnet: string; testnet: string };

export interface Envelope<T = unknown> {
  data: T;
  meta: {
    requestId: string;
    network: 'mainnet' | 'testnet' | string;
    generatedAt: string;
    indexedHeight: number | null;
    page?: { nextCursor?: string | null; prevCursor?: string | null; limit?: number };
    [key: string]: unknown;
  };
}

export declare class ZecBlockError extends Error {
  status: number;
  problem: unknown;
  retryAfter?: number;
}

export interface ClientOptions {
  network?: 'mainnet' | 'testnet';
  baseUrl?: string;
  fetch?: typeof fetch;
}

type Query = Record<string, string | number | boolean | undefined | null>;
type Page = { limit?: number; cursor?: string };

export interface ZecBlockClient {
  get<T = any>(path: string, query?: Query): Promise<Envelope<T>>;
  blocks(page?: Page): Promise<Envelope<any[]>>;
  block(heightOrHash: number | string): Promise<Envelope<any>>;
  transactions(page?: Page): Promise<Envelope<any[]>>;
  transaction(txid: string): Promise<Envelope<any>>;
  address(address: string): Promise<Envelope<any>>;
  mempool(): Promise<Envelope<any>>;
  pools(): Promise<Envelope<any>>;
  paginate<T = any>(path: string, query?: Query): AsyncGenerator<T>;
}

export declare function createClient(options?: ClientOptions): ZecBlockClient;
export declare function zatToZec(zat: string | number | bigint): string;
