'use strict';

/**
 * /v1/stream: blocks, reorgs and address payments, in order, resumable.
 *
 * One hub follows the committed chain and keeps the newest blocks with all
 * their address movements in memory. Connections are matched against that, so
 * a new block costs one read however many addresses are watched, and live
 * matching never sends a watched address to the database.
 *
 * Each connection has a position: the last block it was sent. A connection
 * behind the window is replayed from the database, then joins the live ones
 * inside the same lock that applies new blocks, so nothing is skipped or sent
 * out of order. Watched addresses live in the connection object only; they
 * must never reach a log line.
 */

const { LIMITS, SubscribeError, isPq, cursorOf, parseSubscribe } = require('./protocol');

const DEFAULTS = {
  windowBlocks: 250, // the deepest confirmation notice plus the deepest reorg, with room
  replayChunk: 200,
  concurrentReplays: 2,
  pollMs: 1_000,
  heartbeatMs: 30_000,
  subscribeWithinMs: 30_000,
  pauseBytes: 256 * 1024, // history waits while a client has this much unread
  maxBufferedBytes: 8 * 1024 * 1024,
  maxTotalBufferedBytes: 128 * 1024 * 1024, // over this, clients that read slowly are closed first
  drainMs: 30_000,
  stallMs: 30_000,
};

const OPEN = 1;
const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });

const amounts = (received, sent) => ({
  receivedZat: String(received),
  sentZat: String(sent),
  netZat: String(BigInt(received) - BigInt(sent)),
});

/** This connection's transactions in one block, in block order. */
function transactionsIn(block, addresses) {
  const found = new Map();
  const visit = (address, rows) => rows.forEach(row => {
    let tx = found.get(row.txid);
    if (!tx) {
      tx = { index: row.index, txid: row.txid, height: block.height, time: block.time, coinbase: row.index === 0, addresses: [] };
      found.set(row.txid, tx);
    }
    tx.addresses.push({ address, ...amounts(row.received, row.sent) });
  });
  // Walk whichever side is smaller.
  if (addresses.size < block.movements.size) {
    for (const address of addresses) if (block.movements.has(address)) visit(address, block.movements.get(address));
  } else {
    for (const [address, rows] of block.movements) if (addresses.has(address)) visit(address, rows);
  }
  return [...found.values()].sort((a, b) => a.index - b.index).map(({ index, ...tx }) => tx);
}

function createStreamHub({ reader, network, onError = () => {}, now = Date.now, options = {} }) {
  const settings = { ...DEFAULTS, ...options };
  const connections = new Set();
  let window = [];
  let wholeChain = false; // the window starts where the stored chain starts
  let queue = Promise.resolve();
  let replaying = 0;
  const waiting = [];
  let pending = { entries: new Map() };
  let pollTimer = null;
  let heartbeatTimer = null;
  let stopped = false;
  let advanceQueued = false;

  const locked = work => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };

  const tip = () => {
    const block = window.at(-1);
    return block ? { height: block.height, hash: block.hash, time: block.time } : null;
  };

  function close(conn, code, reason) {
    connections.delete(conn);
    conn.version += 1;
    clearTimeout(conn.subscribeTimer);
    if (conn.ws.readyState === OPEN) conn.ws.close(code, reason);
  }

  const totalUnread = () => {
    let total = 0;
    for (const conn of connections) total += conn.ws.bufferedAmount;
    return total;
  };
  const isFull = conn => conn.ws.bufferedAmount > settings.pauseBytes;

  function send(conn, message) {
    if (conn.ws.readyState !== OPEN) return;
    // Dropping messages would break the order the client relies on. Close
    // instead: it reconnects with its cursor and misses nothing.
    const unread = conn.ws.bufferedAmount;
    if (unread > settings.maxBufferedBytes || (unread > settings.pauseBytes && totalUnread() > settings.maxTotalBufferedBytes)) {
      close(conn, 1013, 'Reading too slowly. Reconnect with your last cursor.');
      conn.ws.terminate?.();
      return;
    }
    conn.ws.send(JSON.stringify(message));
  }

  /** `blockAt(height)` finds the block that just reached the wanted depth. */
  function sendBlock(conn, block, blockAt, replay) {
    const { addresses, confirmations } = conn.watch;
    const data = {
      height: block.height,
      hash: block.hash,
      previousHash: block.previousHash,
      time: block.time,
      transactionCount: block.transactionCount,
      replay,
      transactions: transactionsIn(block, addresses),
    };
    const reached = block.height - confirmations + 1;
    if (confirmations > 1 || conn.confirmedTo < reached - 1) {
      data.confirmed = [];
      for (let height = conn.confirmedTo + 1; height <= reached; height += 1) {
        const settled = blockAt(height);
        if (settled) data.confirmed.push(...transactionsIn(settled, addresses));
      }
    }
    conn.confirmedTo = Math.max(conn.confirmedTo, reached);
    send(conn, { type: 'block', cursor: cursorOf(block), data });
    conn.position = { height: block.height, hash: block.hash };
  }

  function sendReorg(conn, block, removed) {
    send(conn, {
      type: 'reorg',
      cursor: cursorOf(block),
      data: { height: block.height, hash: block.hash, removed },
    });
    // Blocks that stayed on the chain are not confirmed a second time.
    conn.confirmedTo = Math.min(conn.confirmedTo, block.height);
    conn.position = { height: block.height, hash: block.hash };
  }

  const windowBlock = height => (window.length ? window[height - window[0].height] : undefined);

  /** Bring the window up to the committed chain and tell live connections. Runs in the lock. */
  async function advance() {
    if (stopped) return;
    if (!connections.size) { window = []; return; }
    const load = async () => {
      ({ blocks: window, whole: wholeChain } = await reader.latest(settings.windowBlocks));
    };
    if (!window.length) return load();
    for (;;) {
      const { removed, added } = await reader.changes(window, settings.replayChunk);
      if (removed === null) {
        // Deeper than the window. Cursors still resolve from the database.
        window = [];
        for (const conn of connections) if (conn.live) close(conn, 1012, 'Reconnect with your last cursor.');
        return load();
      }
      const live = [...connections].filter(conn => conn.live);
      if (removed) {
        const gone = window.splice(window.length - removed).reverse().map(({ height, hash }) => ({ height, hash }));
        for (const conn of live) sendReorg(conn, window.at(-1), gone);
      }
      for (const block of added) {
        window.push(block);
        for (const conn of live) if (connections.has(conn)) sendBlock(conn, block, windowBlock, false);
      }
      if (window.length > settings.windowBlocks) {
        window.splice(0, window.length - settings.windowBlocks);
        wholeChain = false;
      }
      if (added.length < settings.replayChunk) return;
    }
  }

  function refresh() {
    if (advanceQueued || stopped) return;
    advanceQueued = true;
    void locked(() => { advanceQueued = false; return advance(); }).catch(error => onError('advance', error));
  }

  async function replaySlot(work) {
    if (replaying >= settings.concurrentReplays) await new Promise(resolve => { waiting.push(resolve); });
    else replaying += 1;
    try {
      return await work();
    } finally {
      // Hand the slot over directly, so the count never exceeds the limit.
      const next = waiting.shift();
      if (next) next(); else replaying -= 1;
    }
  }

  async function drained(conn) {
    const deadline = now() + settings.drainMs;
    while (conn.ws.readyState === OPEN && isFull(conn)) {
      if (now() > deadline) {
        close(conn, 1013, 'Reading too slowly. Reconnect with your last cursor.');
        return;
      }
      await sleep(25);
    }
  }

  // How far back the next block's confirmation notice looks: further than
  // asked while blocks are still to confirm after a client lowered its number.
  const depthOf = conn => Math.max(conn.watch.confirmations, conn.position.height - conn.confirmedTo + 1);

  // The lowest position that can continue from the window: the next block's
  // confirmation notice must still find its block there.
  const joinHeight = conn => window[0].height + (wholeChain ? 0 : Math.max(0, depthOf(conn) - 2));

  /** Send what follows the connection's position until it can join the live ones. */
  async function catchUp(conn, version) {
    const current = () => conn.version === version && conn.ws.readyState === OPEN && !stopped;
    let limit = settings.replayChunk;
    let movedAt = now();
    while (current()) {
      const before = conn.position;
      const joined = await locked(async () => {
        if (!current()) return true;
        await advance();
        // Again after the await: a newer subscription owns the position now.
        if (!current()) return true;
        if (!window.length) throw new Error('chain window is empty');
        const block = windowBlock(conn.position.height);
        if (block?.hash !== conn.position.hash || conn.position.height < joinHeight(conn)) return false;
        for (const next of window.slice(conn.position.height - window[0].height + 1)) {
          if (conn.position !== before && isFull(conn)) return false;
          sendBlock(conn, next, windowBlock, true);
        }
        conn.live = true;
        send(conn, { type: 'live', cursor: cursorOf(conn.position), data: { height: conn.position.height } });
        return true;
      });
      if (joined) return;
      if (conn.position !== before) {
        movedAt = now();
        await drained(conn);
        continue;
      }
      await replaySlot(async () => {
        if (!current()) return;
        const batch = await reader.replay({
          parent: conn.position,
          maxHeight: Math.max(window.length ? joinHeight(conn) : 0, conn.position.height),
          limit,
          addresses: [...conn.watch.addresses],
          depth: depthOf(conn),
        });
        if (!current()) return;
        if (!batch) {
          const place = await reader.locate(conn.position);
          if (!current()) return;
          if (!place) throw new SubscribeError('cursor-unknown', 'This cursor is not on the chain. Read the current state again, then subscribe without a cursor.');
          if (place.removed.length) sendReorg(conn, place.block, place.removed);
          return;
        }
        const byHeight = new Map([...batch.earlier, ...batch.blocks].map(block => [block.height, block]));
        let sent = 0;
        for (const block of batch.blocks) {
          if (sent && isFull(conn)) break;
          sendBlock(conn, block, height => byHeight.get(height), true);
          sent += 1;
        }
        // Dense history: next time, read about as much as fits.
        limit = sent < batch.blocks.length ? sent : Math.min(limit * 2, settings.replayChunk);
      });
      // Outside the slot: a client that reads slowly holds up only itself.
      await drained(conn);
      if (conn.position !== before) { movedAt = now(); continue; }
      if (now() - movedAt > settings.stallMs) throw new Error(`no stored block follows ${conn.position.height}`);
      await sleep(100); // the tip moved under us; look again
    }
  }

  function pendingFor(conn, entry) {
    const addresses = [];
    for (const [address, { received, sent }] of entry.addresses) {
      // The node does not name the address of a post-quantum output before it is mined.
      if (conn.watch.addresses.has(address) && !isPq(address)) addresses.push({ address, ...amounts(received, sent) });
    }
    return addresses;
  }

  function sendPending(conn, entry) {
    const addresses = conn.watch && pendingFor(conn, entry);
    if (!addresses?.length) return;
    send(conn, {
      type: 'pending',
      data: { txid: entry.txid, firstSeen: entry.firstSeen, inputsResolved: entry.inputsResolved, addresses },
    });
  }

  async function subscribe(conn, message) {
    const minute = now() - 60_000;
    conn.subscribes = conn.subscribes.filter(time => time > minute);
    if (!conn.service && conn.subscribes.length >= LIMITS.subscribesPerMinute) {
      throw new SubscribeError('rate-limited', `At most ${LIMITS.subscribesPerMinute} subscribe messages per minute.`);
    }
    conn.subscribes.push(now());
    const next = await parseSubscribe(message, network);
    if (next.cursor && !(await reader.locate(next.cursor))) {
      throw new SubscribeError('cursor-unknown', 'This cursor is not on the chain. Read the current state again, then subscribe without a cursor.');
    }
    // The switch happens in one step inside the lock, so no block can be sent
    // between the old subscription and the new one. Until then, and when the
    // request is refused, the old one keeps running.
    const accepted = await locked(async () => {
      await advance();
      if (conn.ws.readyState !== OPEN || stopped) return false;
      const start = window.at(-1);
      if (!start) throw new SubscribeError('unavailable', 'Chain data is not available yet. Try again shortly.');
      if (next.cursor && start.height - next.cursor.height > LIMITS.replayBlocks) {
        throw new SubscribeError('cursor-expired', `A cursor can be at most ${LIMITS.replayBlocks} blocks old. Read the current state again, then subscribe without a cursor.`);
      }
      let others = 0;
      for (const other of connections) if (other !== conn) others += other.watch?.addresses.size || 0;
      if (!conn.service && others + next.addresses.size > LIMITS.totalAddresses) {
        throw new SubscribeError('busy', 'The stream is watching as many addresses as it can. Try again later, or with fewer addresses.');
      }
      // Changing the watch list keeps the place in the chain.
      const kept = !next.cursor && conn.watch;
      conn.version += 1;
      conn.live = false;
      if (!kept) conn.position = next.cursor || { height: start.height, hash: start.hash };
      // Blocks already confirmed stay so, unless something new is asked about them.
      const same = kept && next.confirmations <= kept.confirmations
        && [...next.addresses].every(address => kept.addresses.has(address));
      const usual = conn.position.height - next.confirmations + 1;
      conn.confirmedTo = same ? conn.confirmedTo : Math.min(kept ? conn.confirmedTo : usual, usual);
      conn.watch = { addresses: next.addresses, confirmations: next.confirmations };
      clearTimeout(conn.subscribeTimer);
      send(conn, {
        type: 'subscribed',
        cursor: cursorOf(conn.position),
        data: {
          id: message.id,
          addressCount: next.addresses.size,
          minedOnlyCount: [...next.addresses].filter(isPq).length,
          confirmations: next.confirmations,
          tip: { height: start.height, hash: start.hash, time: start.time },
        },
      });
      for (const entry of pending.entries.values()) sendPending(conn, entry);
      return true;
    });
    const { version } = conn;
    if (accepted) void run(conn, () => catchUp(conn, version));
  }

  function refuse(conn, id, code, detail) {
    conn.strikes += 1;
    if (conn.strikes > 20) { close(conn, 1008, 'Too many invalid messages.'); return; }
    send(conn, { type: 'error', data: { id, code, detail } });
  }

  async function run(conn, work, id = null) {
    try {
      await work();
    } catch (error) {
      if (conn.ws.readyState !== OPEN) return;
      if (error instanceof SubscribeError) {
        refuse(conn, id, error.code, error.message);
        return;
      }
      onError('subscribe', error);
      close(conn, 1011, 'Temporary error. Reconnect with your last cursor.');
    }
  }

  function receive(conn, raw) {
    let message;
    try { message = JSON.parse(raw); } catch { message = null; }
    const id = message && ['string', 'number'].includes(typeof message.id) && String(message.id).length <= 64 ? message.id : null;
    if (message?.type !== 'subscribe') {
      refuse(conn, id, 'message-invalid', 'Send {"type":"subscribe","addresses":[…]}.');
      return;
    }
    // Applied one after the other, so replies come in the order asked.
    if (conn.backlog >= 5) { close(conn, 1008, 'Too many messages at once.'); return; }
    conn.backlog += 1;
    conn.requests = conn.requests
      .then(() => run(conn, () => subscribe(conn, { ...message, id }), id))
      .finally(() => { conn.backlog -= 1; });
  }

  return {
    connect(ws, { service = false } = {}) {
      const conn = {
        ws, service, live: false, version: 0, position: null, watch: null, subscribes: [], strikes: 0, backlog: 0,
        confirmedTo: 0, requests: Promise.resolve(),
      };
      connections.add(conn);
      const gone = () => {
        connections.delete(conn);
        conn.version += 1;
        clearTimeout(conn.subscribeTimer);
      };
      ws.on('close', gone);
      ws.on('error', gone);
      ws.on('message', raw => receive(conn, raw));
      conn.subscribeTimer = setTimeout(() => close(conn, 1008, 'Send a subscribe message within 30 seconds.'), settings.subscribeWithinMs);
      conn.subscribeTimer.unref?.();
      send(conn, { type: 'hello', data: { network, limits: { addresses: LIMITS.addresses, confirmations: LIMITS.confirmations, replayBlocks: LIMITS.replayBlocks } } });
      return conn;
    },
    /** Look for new blocks now; also runs on a timer. */
    refresh,
    onPending: entry => { for (const conn of connections) sendPending(conn, entry); },
    onDropped: entry => {
      for (const conn of connections) {
        if (conn.watch && pendingFor(conn, entry).length) send(conn, { type: 'dropped', data: { txid: entry.txid } });
      }
    },
    usePending(watch) { pending = watch; },
    start() {
      pollTimer = setInterval(() => { if (connections.size || window.length) refresh(); }, settings.pollMs);
      heartbeatTimer = setInterval(() => {
        for (const conn of connections) send(conn, { type: 'heartbeat', data: { tip: tip() } });
      }, settings.heartbeatMs);
      pollTimer.unref?.();
      heartbeatTimer.unref?.();
    },
    stop() {
      stopped = true;
      clearInterval(pollTimer);
      clearInterval(heartbeatTimer);
      for (const conn of [...connections]) close(conn, 1012, 'Restarting. Reconnect with your last cursor.');
      for (const resolve of waiting.splice(0)) resolve();
    },
    stats: () => ({
      connections: connections.size,
      live: [...connections].filter(conn => conn.live).length,
      tip: tip()?.height ?? null,
    }),
  };
}

module.exports = { createStreamHub, transactionsIn };
