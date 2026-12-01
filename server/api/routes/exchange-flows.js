/**
 * Exchange flow routes
 * /api/exchange-flows/daily — daily deposits, withdrawals and net flow of
 * labelled exchange and custody wallets (migration 046, jobs/refresh-exchange-flows.js).
 * /api/exchange-flows/events — the individual classified events behind them.
 * /api/exchange-flows/counterparties — deposits and withdrawals split by the
 * pool type of the other side (transparent, shielded, mixed).
 * /api/exchange-flows/traces — one step further: whether withdrawn ZEC was
 * shielded, moved on or held within 7 days, and where deposits came from.
 * /api/exchange-flows/balances — ZEC held at labelled wallets per UTC day
 * (migration 051).
 *
 * Exact zatoshi decimal strings. 503 until the first full rebuild completes;
 * status 'stale' (with staleReason) when labels, classifier or tip moved on.
 * Days outside coverage are null, never zero.
 */
const express = require('express');
const { createListCache } = require('../list-cache');
const { dailyFlows, flowEvents, counterpartyTotals, ExchangeFlowQueryError } = require('../../lib/exchange-flow-store');
const { flowTraces } = require('../../lib/exchange-flow-traces');
const { exchangeBalances } = require('../../lib/exchange-balances');
const { logSafeError } = require('../lib/safe-log');

const router = express.Router();
const cacheFallback = createListCache({ enabled: false });

router.get('/api/exchange-flows/daily', async (req, res) => {
  try {
    const { entity, from, to } = req.query;
    const pool = req.app.locals.pool;
    const tip = req.app.locals.chainTip;
    const data = await (req.app.locals.listCache || cacheFallback).getOrLoad({
      family: 'exchange-flows-daily-v1',
      params: { entity: entity ?? 'all', from: from ?? null, to: to ?? null, day: new Date().toISOString().slice(0, 10),
        tipHeight: tip?.height ?? 0, tipHash: tip?.hash ?? '' },
      freshTtlSeconds: 60, staleTtlSeconds: 61, cacheable: true, shouldCache: value => value?.success === true,
      load: () => dailyFlows(pool, { entity, from, to }),
    });
    res.json(data.value);
  } catch (error) {
    if (error instanceof ExchangeFlowQueryError) {
      if (error.status === 503) res.set('Retry-After', '300');
      return res.status(error.status).json({ success: false, error: error.publicMessage, ...(error.reason ? { reason: error.reason } : {}) });
    }
    logSafeError('Exchange flow history failed:', error);
    res.status(500).json({ success: false, error: 'Exchange flow history unavailable' });
  }
});

// Individual classified events behind the daily totals: newest or largest
// first, filter-bound keyset cursor. Same unavailable/stale semantics.
router.get('/api/exchange-flows/events', async (req, res) => {
  try {
    const { entity, direction, from, to, minZat, sort, limit, cursor } = req.query;
    const pool = req.app.locals.pool;
    const tip = req.app.locals.chainTip;
    const data = await (req.app.locals.listCache || cacheFallback).getOrLoad({
      family: 'exchange-flows-events-v1',
      params: { entity: entity ?? 'all', direction: direction ?? 'all', from: from ?? null, to: to ?? null, minZat: minZat ?? null,
        sort: sort ?? 'time', limit: limit ?? null, cursor: cursor ?? null, day: new Date().toISOString().slice(0, 10),
        tipHeight: tip?.height ?? 0, tipHash: tip?.hash ?? '' },
      freshTtlSeconds: 60, staleTtlSeconds: 61, cacheable: true, shouldCache: value => value?.success === true,
      load: () => flowEvents(pool, { entity, direction, from, to, minZat, sort, limit, cursor }),
    });
    res.json(data.value);
  } catch (error) {
    if (error instanceof ExchangeFlowQueryError) {
      if (error.status === 503) res.set('Retry-After', '300');
      return res.status(error.status).json({ success: false, error: error.publicMessage, ...(error.reason ? { reason: error.reason } : {}) });
    }
    logSafeError('Exchange flow events failed:', error);
    res.status(500).json({ success: false, error: 'Exchange flow events unavailable' });
  }
});

// Range totals by counterparty pool type, per entity set and per entity.
router.get('/api/exchange-flows/counterparties', async (req, res) => {
  try {
    const { entity, from, to } = req.query;
    const pool = req.app.locals.pool;
    const tip = req.app.locals.chainTip;
    const data = await (req.app.locals.listCache || cacheFallback).getOrLoad({
      family: 'exchange-flows-counterparties-v1',
      params: { entity: entity ?? 'all', from: from ?? null, to: to ?? null, day: new Date().toISOString().slice(0, 10),
        tipHeight: tip?.height ?? 0, tipHash: tip?.hash ?? '' },
      freshTtlSeconds: 60, staleTtlSeconds: 61, cacheable: true, shouldCache: value => value?.success === true,
      load: () => counterpartyTotals(pool, { entity, from, to }),
    });
    res.json(data.value);
  } catch (error) {
    if (error instanceof ExchangeFlowQueryError) {
      if (error.status === 503) res.set('Retry-After', '300');
      return res.status(error.status).json({ success: false, error: error.publicMessage, ...(error.reason ? { reason: error.reason } : {}) });
    }
    logSafeError('Exchange flow counterparties failed:', error);
    res.status(500).json({ success: false, error: 'Exchange flow counterparties unavailable' });
  }
});

// One step beyond each event (migration 050). Untraced events are pending.
router.get('/api/exchange-flows/traces', async (req, res) => {
  try {
    const { entity, from, to } = req.query;
    const pool = req.app.locals.pool;
    const tip = req.app.locals.chainTip;
    const data = await (req.app.locals.listCache || cacheFallback).getOrLoad({
      family: 'exchange-flows-traces-v1',
      params: { entity: entity ?? 'all', from: from ?? null, to: to ?? null, day: new Date().toISOString().slice(0, 10),
        tipHeight: tip?.height ?? 0, tipHash: tip?.hash ?? '' },
      freshTtlSeconds: 60, staleTtlSeconds: 61, cacheable: true, shouldCache: value => value?.success === true,
      load: () => flowTraces(pool, { entity, from, to }),
    });
    res.json(data.value);
  } catch (error) {
    if (error instanceof ExchangeFlowQueryError) {
      if (error.status === 503) res.set('Retry-After', '300');
      return res.status(error.status).json({ success: false, error: error.publicMessage, ...(error.reason ? { reason: error.reason } : {}) });
    }
    logSafeError('Exchange flow traces failed:', error);
    res.status(500).json({ success: false, error: 'Exchange flow traces unavailable' });
  }
});

// End-of-day balance of labelled wallets (migration 051). 503 until built.
router.get('/api/exchange-flows/balances', async (req, res) => {
  try {
    const { entity, from, to } = req.query;
    const pool = req.app.locals.pool;
    const tip = req.app.locals.chainTip;
    const data = await (req.app.locals.listCache || cacheFallback).getOrLoad({
      family: 'exchange-flows-balances-v1',
      params: { entity: entity ?? 'all', from: from ?? null, to: to ?? null, day: new Date().toISOString().slice(0, 10),
        tipHeight: tip?.height ?? 0, tipHash: tip?.hash ?? '' },
      freshTtlSeconds: 60, staleTtlSeconds: 61, cacheable: true, shouldCache: value => value?.success === true,
      load: () => exchangeBalances(pool, { entity, from, to }),
    });
    res.json(data.value);
  } catch (error) {
    if (error instanceof ExchangeFlowQueryError) {
      if (error.status === 503) res.set('Retry-After', '300');
      return res.status(error.status).json({ success: false, error: error.publicMessage, ...(error.reason ? { reason: error.reason } : {}) });
    }
    logSafeError('Exchange balances failed:', error);
    res.status(500).json({ success: false, error: 'Exchange balances unavailable' });
  }
});

module.exports = router;
