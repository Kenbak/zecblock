'use strict';

/**
 * Close an http.Server without waiting on keep-alive connections.
 *
 * server.close() stops new connections, but a reverse proxy keeps its existing
 * ones open and goes on sending requests through them. Closing the idle ones
 * once is not enough: a connection that is busy at that moment becomes idle
 * later and holds the server open until the caller's force-exit timer.
 *
 * Requests in progress finish normally. Whatever is still open after
 * closeAfterMs is cut, so the caller can close its datastores cleanly.
 */
function drainConnections(server, onClosed, { sweepMs = 100, closeAfterMs = 7_000 } = {}) {
  // Runs before the app: tells the client not to reuse this connection.
  server.prependListener('request', (req, res) => {
    res.setHeader('Connection', 'close');
  });

  const sweep = setInterval(() => server.closeIdleConnections(), sweepMs);
  const cutoff = setTimeout(() => server.closeAllConnections(), closeAfterMs);

  server.close((error) => {
    clearInterval(sweep);
    clearTimeout(cutoff);
    onClosed(error);
  });
  server.closeIdleConnections();
}

module.exports = { drainConnections };
