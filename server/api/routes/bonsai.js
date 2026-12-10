'use strict';

/**
 * Post-quantum "try it" endpoints for Bonsai Testnet (and Regtest devnets).
 *
 * GET  /api/bonsai/config          Chain facts the browser builder needs (network,
 *                                  NU8 height, tip, fees) and the faucet's state.
 * GET  /api/bonsai/coins/:address  Confirmed, canonical, unspent Bonsai coins of
 *                                  one address (at most 50).
 * POST /api/bonsai/faucet          { address } -> pays the faucet drip to a Bonsai
 *                                  address: { txid, vout, valueZat }. Limits: per IP
 *                                  (BONSAI_FAUCET_PER_IP_HOUR, 6), per address (one per
 *                                  10 min) and overall (BONSAI_FAUCET_PER_HOUR, 60).
 * GET  /api/bonsai/tx/:txid        { confirmed, height }: 200 while pending too, so
 *                                  a widget polling it logs no errors on its host page.
 *
 * Signed transactions go out through POST /api/tx/broadcast. Nothing here holds
 * a visitor key; the only key is the faucet's (lib/bonsai-faucet.js). Mounted
 * only on Testnet/Regtest APIs with BONSAI_FAUCET_SEED_FILE set; never on
 * mainnet. Responses are CORS-open like the rest of the API so the embeddable
 * widget (packages/bonsai) works on other sites. Amounts are integer zatoshis
 * as strings. Addresses are never logged.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const { logSafeError } = require('../lib/safe-log');
const { BonsaiFaucet, loadWasm, readConfig, readCoins } = require('../lib/bonsai-faucet');

const DRIP_PER_ADDRESS_MS = 10 * 60 * 1000;

// Visitor-facing faucet errors, by code. Raw error messages never reach a response.
const FAUCET_ERRORS = {
  FAUCET_SELF: [400, 'That is the faucet address.'],
  FAUCET_EMPTY: [503, 'The faucet is refilling. Try again in a minute.'],
};
const MAINTAIN_MS = 60 * 1000;

function createBonsaiRouter({ config = readConfig(), faucetFactory } = {}) {
  const router = express.Router();
  router.startOnBoot = () => Promise.resolve(null);
  if (!config.enabled) return router;
  const networkName = config.network === 'regtest' ? 'Regtest' : 'Testnet';
  const prefix = config.network === 'regtest' ? 'turegtest1' : 'tutest1';

  let faucet = null;
  let faucetError = null;
  let ready = null;
  const recentAddresses = new Map(); // canonical address -> last drip ms

  function start(app) {
    if (!ready) {
      const make = faucetFactory || (() => new BonsaiFaucet({
        pool: app.locals.pool,
        callRpc: app.locals.callZebraRPC,
        config,
      }));
      ready = make().init().then((f) => {
        faucet = f;
        const tick = () => f.maintain()
          .then((r) => {
            if (r.split) console.log(`[bonsai-faucet] split into ${r.split.pieces} coins`);
            if (r.topup) console.log(`[bonsai-faucet] top-up request: HTTP ${r.topup.status}`);
          })
          .catch((err) => logSafeError('[bonsai-faucet] maintain:', err));
        if (!faucetFactory) setInterval(tick, MAINTAIN_MS).unref();
        tick();
        return f;
      }).catch((err) => {
        faucetError = err;
        logSafeError('[bonsai-faucet] unavailable, will retry:', err);
        ready = null; // the next request or boot retry tries again
        return null;
      });
    }
    return ready;
  }

  // Start at boot, not on the first visitor: the maintain loop keeps the
  // faucet topped up even when nobody opens the page after a restart. A node
  // that is down (e.g. mid-reset) is retried every minute until it answers.
  function startOnBoot(app) {
    const attempt = () => start(app).then((f) => {
      if (!f) setTimeout(attempt, MAINTAIN_MS).unref();
    });
    return attempt();
  }

  async function canonical(address) {
    if (typeof address !== 'string' || address.length > 256) return null;
    const wasm = await loadWasm();
    try {
      return wasm.canonicalAddress(address.trim(), config.network);
    } catch {
      return null;
    }
  }

  const faucetLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: Number.parseInt(process.env.BONSAI_FAUCET_PER_IP_HOUR, 10) || 6,
    keyGenerator: (req) => ipKeyGenerator(req.ip),
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'You have used the faucet a lot this hour. Try again later.' }),
  });

  router.get('/api/bonsai/config', async (req, res) => {
    const f = await start(req.app);
    if (!f) return res.status(503).json({ error: 'The post-quantum faucet is unavailable.' });
    try {
      const [chain, status] = await Promise.all([f.chain(), f.status()]);
      const net = config.network;
      res.set('Cache-Control', 'no-store');
      res.json({
        network: net,
        nu8Height: chain.nu8Height,
        tipHeight: chain.tipHeight,
        active: chain.tipHeight + 1 >= chain.nu8Height,
        fees: {
          oneToOneZat: String(f.wasm.transferFee(1, 1, net, chain.nu8Height)),
          oneToTwoZat: String(f.wasm.transferFee(1, 2, net, chain.nu8Height)),
        },
        faucet: status,
      });
    } catch (err) {
      logSafeError('[bonsai] config:', err);
      res.status(502).json({ error: 'Could not reach the node.' });
    }
  });

  router.get('/api/bonsai/coins/:address', async (req, res) => {
    const address = await canonical(req.params.address);
    if (!address) return res.status(400).json({ error: `Not a Bonsai address for ${networkName}.` });
    try {
      const coins = await readCoins(req.app.locals.pool, address, 50);
      res.set('Cache-Control', 'no-store');
      res.json({ address, coins });
    } catch (err) {
      logSafeError('[bonsai] coins:', err);
      res.status(500).json({ error: 'Could not read coins.' });
    }
  });

  router.get('/api/bonsai/tx/:txid', async (req, res) => {
    const txid = String(req.params.txid || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(txid)) return res.status(400).json({ error: 'A transaction id is 64 hex characters.' });
    try {
      const { rows } = await req.app.locals.pool.query(
        `SELECT t.block_height FROM transactions t
         JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
         WHERE t.txid = $1 LIMIT 1`, [txid]);
      res.set('Cache-Control', 'no-store');
      const height = rows[0] ? Number(rows[0].block_height) : null;
      res.json({ txid, confirmed: Boolean(height), height });
    } catch (err) {
      logSafeError('[bonsai] tx status:', err);
      res.status(500).json({ error: 'Could not read the transaction.' });
    }
  });

  // A ceiling for everyone together, so many addresses or IPs cannot drain the
  // faucet faster than it refills (default 60 drips an hour, 0.6 TAZ at 0.01).
  const globalLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: Number.parseInt(process.env.BONSAI_FAUCET_PER_HOUR, 10) || 60,
    keyGenerator: () => 'all',
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'The faucet is busy this hour. Try again later.' }),
  });

  router.post('/api/bonsai/faucet', faucetLimiter, globalLimiter, async (req, res) => {
    const f = await start(req.app);
    if (!f) return res.status(503).json({ error: 'The post-quantum faucet is unavailable.' });
    const address = await canonical(req.body?.address);
    if (!address) return res.status(400).json({ error: `Enter a Bonsai address for ${networkName} (${prefix}…).` });
    const now = Date.now();
    for (const [a, t] of recentAddresses) if (now - t > DRIP_PER_ADDRESS_MS) recentAddresses.delete(a);
    if (recentAddresses.has(address)) {
      return res.status(429).json({ error: 'This address was paid a moment ago. Wait for it to confirm.' });
    }
    try {
      const paid = await f.drip(address);
      recentAddresses.set(address, now);
      res.json(paid);
    } catch (err) {
      const known = FAUCET_ERRORS[err.code];
      if (known) return res.status(known[0]).json({ error: known[1] });
      logSafeError('[bonsai] faucet:', err);
      res.status(502).json({ error: 'The faucet could not send. Try again shortly.' });
    }
  });

  router.startOnBoot = startOnBoot;
  router._state = () => ({ faucet, faucetError });
  return router;
}

module.exports = { createBonsaiRouter };
