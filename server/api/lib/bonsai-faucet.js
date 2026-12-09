'use strict';

/**
 * Post-quantum (Bonsai) test-coin faucet for a Testnet or Regtest NU8 network.
 *
 * The faucet holds one Bonsai key (seed file, never logged) and pays small
 * amounts to visitors' Bonsai addresses so they can sign their own
 * post-quantum transaction in the browser (app/try-post-quantum). It builds
 * and signs with the same WebAssembly as the page (packages/bonsai).
 *
 * Coins: only confirmed, canonical, unspent outputs that pay the faucet
 * address. A coin the faucet has just spent stays reserved in memory until
 * the indexer marks it spent (or the reservation expires), because mempool
 * spends are not in the database. When few coins are spendable, the largest
 * coin is split into equal pieces so visitors do not wait on each other's
 * change. Optionally the faucet tops itself up from an upstream faucet
 * (Valar's Bonsai Testnet faucet), server-side only.
 *
 * Amounts are integer zatoshis; values cross the WASM boundary as strings.
 */

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const WASM_DIR = path.resolve(__dirname, '../../../packages/bonsai/wasm');
const RESERVATION_MS = 20 * 60 * 1000;
const NU8_CACHE_MS = 10 * 60 * 1000;

let wasmPromise = null;
/** Loads the Bonsai WebAssembly module once. */
function loadWasm() {
  if (!wasmPromise) {
    wasmPromise = import(pathToFileURL(path.join(WASM_DIR, 'bonsai.js')).href).then((mod) => {
      mod.initSync({ module: fs.readFileSync(path.join(WASM_DIR, 'bonsai_bg.wasm')) });
      return mod;
    });
  }
  return wasmPromise;
}

/** The Bonsai network name for this API's NETWORK, or null where no faucet may run. */
function faucetNetwork(env = process.env) {
  const network = String(env.ZCASH_NETWORK || env.NETWORK || '').toLowerCase();
  if (network === 'testnet') return 'test';
  if (network === 'regtest') return 'regtest';
  return null; // Never on mainnet.
}

function positiveBigInt(value, fallback) {
  try {
    const v = BigInt(String(value ?? '').trim());
    return v > 0n ? v : fallback;
  } catch {
    return fallback;
  }
}

function readConfig(env = process.env) {
  const network = faucetNetwork(env);
  const seedFile = env.BONSAI_FAUCET_SEED_FILE || '';
  return {
    network,
    seedFile,
    enabled: Boolean(network && seedFile),
    dripZat: positiveBigInt(env.BONSAI_FAUCET_DRIP_ZAT, 1_000_000n),
    minCoins: Number.parseInt(env.BONSAI_FAUCET_MIN_COINS, 10) || 12,
    splitInto: Number.parseInt(env.BONSAI_FAUCET_SPLIT_INTO, 10) || 20,
    topupUrl: env.BONSAI_FAUCET_TOPUP_URL || '',
    topupBelowZat: positiveBigInt(env.BONSAI_FAUCET_TOPUP_BELOW_ZAT, 50_000_000n),
  };
}

const COINS_SQL = `
  SELECT o.txid, o.vout_index, o.value::text AS value, t.block_height
  FROM transaction_outputs o
  JOIN transactions t ON t.txid = o.txid
  JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
  WHERE o.address = $1 AND o.script_type = 'pq_bonsai' AND o.spent = false
  ORDER BY o.value DESC, t.block_height, o.txid, o.vout_index
  LIMIT $2`;

/** Confirmed, canonical, unspent Bonsai coins of an address. */
async function readCoins(pool, address, limit = 200) {
  const { rows } = await pool.query(COINS_SQL, [address, limit]);
  return rows.map((r) => ({
    txid: r.txid,
    vout: Number(r.vout_index),
    valueZat: String(r.value),
    height: Number(r.block_height),
  }));
}

/** NU8 activation height and tip from the node. */
async function readChain(callRpc) {
  const info = await callRpc('getblockchaininfo', []);
  const nu8 = Object.values(info?.upgrades || {}).find((u) => String(u?.name).toUpperCase() === 'NU8');
  const nu8Height = Number(nu8?.activationheight);
  if (!Number.isInteger(nu8Height) || nu8Height <= 0) throw new Error('NU8 has no activation height on this node');
  return { nu8Height, tipHeight: Number(info.blocks), nu8Status: nu8.status || null };
}

class BonsaiFaucet {
  constructor({ pool, callRpc, config = readConfig(), fetchImpl = globalThis.fetch, now = () => Date.now(), log = console } = {}) {
    this.pool = pool;
    this.callRpc = callRpc;
    this.config = config;
    this.fetch = fetchImpl;
    this.now = now;
    this.log = log;
    this.reserved = new Map(); // "txid:vout" -> expiry ms
    this.chainCache = null;
    this.key = null;
    this.address = null;
    this.lastTopup = 0;
    this.queue = Promise.resolve();
  }

  async init() {
    if (!this.config.enabled) throw new Error('Bonsai faucet is not configured');
    const wasm = await loadWasm();
    const hex = fs.readFileSync(this.config.seedFile, 'utf8').trim();
    if (!/^[0-9a-f]{120}$/i.test(hex)) throw new Error('BONSAI_FAUCET_SEED_FILE must hold 60 bytes of hex');
    this.wasm = wasm;
    this.key = new wasm.BonsaiKey(Buffer.from(hex, 'hex'), false);
    this.address = this.key.address(this.config.network);
    return this;
  }

  /** Runs `fn` after every earlier faucet operation: coin selection is sequential. */
  serial(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async chain() {
    const t = this.now();
    if (!this.chainCache || t - this.chainCache.at > NU8_CACHE_MS) {
      this.chainCache = { at: t, ...(await readChain(this.callRpc)) };
    }
    const tipHeight = Number(await this.callRpc('getblockcount', []));
    return { ...this.chainCache, tipHeight };
  }

  /** Spendable coins: confirmed and not reserved by a pending faucet spend. */
  async spendable() {
    const t = this.now();
    for (const [k, exp] of this.reserved) if (exp <= t) this.reserved.delete(k);
    const coins = await readCoins(this.pool, this.address);
    const live = new Set(coins.map((c) => `${c.txid}:${c.vout}`));
    for (const k of this.reserved.keys()) if (!live.has(k)) this.reserved.delete(k); // now spent in the DB
    return { all: coins, free: coins.filter((c) => !this.reserved.has(`${c.txid}:${c.vout}`)) };
  }

  async status() {
    const { all, free } = await this.spendable();
    const balance = all.reduce((s, c) => s + BigInt(c.valueZat), 0n);
    return {
      address: this.address,
      dripZat: this.config.dripZat.toString(),
      balanceZat: balance.toString(),
      coins: all.length,
      spendableCoins: free.filter((c) => BigInt(c.valueZat) >= this.minCoinZat()).length,
    };
  }

  minCoinZat() {
    // A coin must cover a drip, the fee and some change.
    return this.config.dripZat * 2n;
  }

  async broadcast(tx, coins) {
    for (const c of coins) this.reserved.set(`${c.txid}:${c.vout}`, this.now() + RESERVATION_MS);
    try {
      this.wasm.verifyTransfer(tx.hex, this.config.network, this.address, coins.map((c) => [c.txid, c.vout, c.valueZat]));
      const txid = await this.callRpc('sendrawtransaction', [tx.hex]);
      if (txid !== tx.txid) throw new Error('node returned a different txid');
      return txid;
    } catch (err) {
      // Release only when the node certainly did not take it.
      for (const c of coins) this.reserved.delete(`${c.txid}:${c.vout}`);
      throw err;
    }
  }

  /** Pays one drip to `address` (canonical Bonsai address of this network). */
  drip(address) {
    return this.serial(async () => {
      if (address === this.address) throw Object.assign(new Error('faucet address'), { status: 400, code: 'FAUCET_SELF' });
      const { free } = await this.spendable();
      const need = this.minCoinZat();
      // Smallest coin that covers it keeps large coins for splitting.
      const coin = free.filter((c) => BigInt(c.valueZat) >= need).sort((a, b) => (BigInt(a.valueZat) < BigInt(b.valueZat) ? -1 : 1))[0];
      if (!coin) throw Object.assign(new Error('no spendable coin'), { status: 503, code: 'FAUCET_EMPTY' });
      const { nu8Height, tipHeight } = await this.chain();
      const tx = this.wasm.buildTransfer(
        this.key, this.config.network, nu8Height, tipHeight + 1,
        [[coin.txid, coin.vout, coin.valueZat]],
        [[address, this.config.dripZat.toString()]],
        this.address,
      );
      const txid = await this.broadcast(tx, [coin]);
      return { txid, vout: 0, valueZat: this.config.dripZat.toString(), address, fee: tx.fee };
    });
  }

  /** Splits the largest coin when too few are spendable; tops up when low. */
  maintain() {
    return this.serial(async () => {
      const { all, free } = await this.spendable();
      const need = this.minCoinZat();
      const usable = free.filter((c) => BigInt(c.valueZat) >= need);
      const balance = all.reduce((s, c) => s + BigInt(c.valueZat), 0n);
      const result = { split: null, topup: null };

      if (usable.length < this.config.minCoins && free.length) {
        const biggest = free[0]; // readCoins orders by value, largest first
        const { nu8Height, tipHeight } = await this.chain();
        const value = BigInt(biggest.valueZat);
        // Pieces of at least two coins' worth each, plus the change output.
        const fit = value / (need * 2n) - 1n;
        const count = Number(fit < BigInt(this.config.splitInto) ? fit : BigInt(this.config.splitInto));
        const fee = count >= 2 ? BigInt(this.wasm.transferFee(1, count + 1, this.config.network, nu8Height)) : 0n;
        const piece = count >= 2 ? (value - fee) / BigInt(count + 1) : 0n;
        if (count >= 2 && piece >= need) {
          const outputs = Array.from({ length: count }, () => [this.address, piece.toString()]);
          const tx = this.wasm.buildTransfer(
            this.key, this.config.network, nu8Height, tipHeight + 1,
            [[biggest.txid, biggest.vout, biggest.valueZat]], outputs, this.address,
          );
          result.split = { txid: await this.broadcast(tx, [biggest]), pieces: count, pieceZat: piece.toString() };
        }
      }

      const t = this.now();
      if (this.config.topupUrl && balance < this.config.topupBelowZat && t - this.lastTopup > 4 * 60 * 1000) {
        this.lastTopup = t;
        const res = await this.fetch(this.config.topupUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ address: this.address }),
          signal: AbortSignal.timeout(10_000),
        });
        result.topup = { status: res.status };
      }
      return result;
    });
  }
}

module.exports = { BonsaiFaucet, loadWasm, readConfig, readCoins, readChain, faucetNetwork, COINS_SQL };
