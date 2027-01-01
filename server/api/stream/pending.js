'use strict';

/**
 * Transparent movements of the transactions now in the node's mempool.
 *
 * Fed by the node's mempool stream and checked against getrawmempool on a
 * timer, so a missed notification is repaired. Amounts are BigInt zatoshis.
 * A payment's sender side needs the outputs it spends: from the database, or
 * from another pending transaction. Until all are found, `inputsResolved` is
 * false rather than a guess.
 */

const MAX_PENDING = 20_000;
const DROP_CHECK_MS = 5_000;

const outputValue = out => BigInt(out.valueZat ?? Math.round((out.value || 0) * 1e8));

function createPendingWatch({ callRpc, reader, onPending, onDropped, onError = () => {}, now = Date.now,
  dropCheckMs = DROP_CHECK_MS }) {
  const entries = new Map();
  const loading = new Map(); // txid -> token; replaced or removed when the result is no longer wanted
  const missing = new Set(); // absent from the last mempool check
  const dropTimers = new Map();
  let checking = null;
  let stopped = false;

  function forget(txid) {
    loading.delete(txid);
    missing.delete(txid);
    clearTimeout(dropTimers.get(txid));
    dropTimers.delete(txid);
  }

  async function build(txid, tx) {
    const outputs = new Map((tx.vout || []).map(out => [out.n,
      { address: out.scriptPubKey?.addresses?.[0] ?? out.scriptPubKey?.address ?? null, value: outputValue(out).toString() }]));
    const spends = [...(tx.vin || []), ...(tx.pqvin || [])]
      .filter(input => input.txid && Number.isInteger(input.vout))
      .map(input => ({ txid: input.txid, n: input.vout }));
    const addresses = new Map();
    const move = (address, field, value) => {
      if (!address) return;
      const total = addresses.get(address) || { received: 0n, sent: 0n };
      total[field] += BigInt(value);
      addresses.set(address, total);
    };
    for (const out of outputs.values()) move(out.address, 'received', out.value);
    const known = spends.length ? await reader.outputs(spends) : new Map();
    let inputsResolved = true;
    for (const { txid: parent, n } of spends) {
      const out = known.get(`${parent}:${n}`) || entries.get(parent)?.outputs.get(n);
      if (out) move(out.address, 'sent', out.value);
      else inputsResolved = false;
    }
    return { txid, firstSeen: Math.floor(now() / 1000), addresses, inputsResolved, outputs };
  }

  /** `tx` may be a promise: registered at once, so MINED can cancel it while it loads. */
  async function add(txid, tx = null) {
    const timer = dropTimers.get(txid);
    if (timer) { clearTimeout(timer); dropTimers.delete(txid); }
    missing.delete(txid);
    const previous = entries.get(txid);
    if (stopped || loading.has(txid) || previous?.inputsResolved || entries.size >= MAX_PENDING) return;
    const token = {};
    loading.set(txid, token);
    try {
      const verbose = await (tx || callRpc('getrawtransaction', [txid, 1]));
      if (verbose.confirmations > 0) return; // mined since the mempool was listed
      const entry = await build(txid, verbose);
      if (loading.get(txid) !== token || stopped) return;
      if (previous) {
        if (!entry.inputsResolved) return;
        entry.firstSeen = previous.firstSeen;
      }
      entries.set(txid, entry);
      onPending(entry);
    } catch (error) {
      onError('pending', error); // The next check retries it.
    } finally {
      if (loading.get(txid) === token) loading.delete(txid);
    }
  }

  function mined(txid) {
    forget(txid);
    entries.delete(txid);
  }

  // The node can report a transaction gone when it was mined, before its block
  // is indexed. Wait, then ask the node itself before calling it dropped.
  function invalidated(txid) {
    loading.delete(txid);
    if (!entries.has(txid) || dropTimers.has(txid) || stopped) return;
    const timer = setTimeout(async () => {
      try {
        const listed = await callRpc('getrawmempool', []);
        const known = listed.includes(txid) || await reader.isMined(txid)
          || (await callRpc('getrawtransaction', [txid, 1]).catch(() => null))?.confirmations > 0;
        if (dropTimers.get(txid) !== timer) return;
        if (listed.includes(txid)) { dropTimers.delete(txid); return; } // back in the mempool
        const entry = entries.get(txid);
        mined(txid);
        if (entry && !known) onDropped(entry);
      } catch (error) {
        if (dropTimers.get(txid) === timer) dropTimers.delete(txid);
        onError('dropped', error);
      }
    }, dropCheckMs);
    timer.unref?.();
    dropTimers.set(txid, timer);
  }

  async function check() {
    try {
      const listed = new Set(await callRpc('getrawmempool', []));
      for (const txid of entries.keys()) {
        if (listed.has(txid)) missing.delete(txid);
        else if (missing.has(txid)) invalidated(txid);
        else missing.add(txid);
      }
      const wanted = [...listed].filter(txid => !entries.get(txid)?.inputsResolved);
      const next = async () => { while (wanted.length && !stopped) await add(wanted.shift()); };
      await Promise.all([next(), next(), next(), next()]);
    } catch (error) {
      onError('mempool', error);
    }
  }

  return {
    entries,
    add,
    mined,
    invalidated,
    check: () => { checking ||= check().finally(() => { checking = null; }); return checking; },
    stop() {
      stopped = true;
      for (const timer of dropTimers.values()) clearTimeout(timer);
      dropTimers.clear();
    },
  };
}

module.exports = { createPendingWatch };
