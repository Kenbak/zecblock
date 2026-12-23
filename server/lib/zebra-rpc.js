'use strict';

const http = require('http');
const fs = require('fs');

/**
 * Shared Zebra RPC client for CipherScan jobs and scripts.
 *
 * Canonical implementation extracted from server/api/server.js.
 * Route handlers should continue using req.app.locals.callZebraRPC
 * (which points to the same code but shares the server's HTTP agent).
 */

const zebraAgent = new http.Agent({
  keepAlive: true,
  maxSockets: 4,
  maxFreeSockets: 2,
  timeout: 10000,
});

// Caps how much of a single RPC response we will buffer in memory. A
// misbehaving/oversized response (e.g. a huge verbose block or mempool dump)
// aborts the request instead of growing `data` without bound.
const MAX_RPC_RESPONSE_BYTES = 50 * 1024 * 1024; // 50 MB

// Cache the parsed cookie asynchronously keyed on file identity/metadata
// (inode, size, nanosecond mtime/ctime) so steady-state RPC calls never block
// the event loop or re-read unchanged files, while Zakura cookie rotation on
// restart is detected immediately (plus a one-shot forced reload on HTTP 401).
let cookieCache = null;

function _resetCookieCache() {
  cookieCache = null;
}

function getEnvFallbackAuth() {
  const rpcUser = process.env.ZCASH_RPC_USER || '__cookie__';
  const rpcPassword = process.env.ZCASH_RPC_PASSWORD || '';
  return Buffer.from(`${rpcUser}:${rpcPassword}`).toString('base64');
}

async function getAuth({ forceReload = false } = {}) {
  const cookieFile = process.env.ZEBRA_RPC_COOKIE_FILE || '/root/.cache/zebra/.cookie';
  try {
    const stat = await fs.promises.stat(cookieFile, { bigint: true });
    if (
      !forceReload &&
      cookieCache &&
      cookieCache.file === cookieFile &&
      cookieCache.ino === stat.ino &&
      cookieCache.size === stat.size &&
      cookieCache.mtimeNs === stat.mtimeNs &&
      cookieCache.ctimeNs === stat.ctimeNs
    ) {
      return cookieCache.auth;
    }

    const cookie = (await fs.promises.readFile(cookieFile, 'utf8')).trim();
    if (cookie) {
      const auth = Buffer.from(cookie).toString('base64');
      cookieCache = {
        file: cookieFile,
        ino: stat.ino,
        size: stat.size,
        mtimeNs: stat.mtimeNs,
        ctimeNs: stat.ctimeNs,
        auth,
      };
      return auth;
    }
    cookieCache = null;
  } catch {
    if (cookieCache && cookieCache.file === cookieFile) {
      cookieCache = null;
    }
  }
  return getEnvFallbackAuth();
}

function sendRpcRequest({ url, requestBody, auth, timeout }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: 'POST',
        agent: zebraAgent,
        timeout,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(requestBody),
          'Authorization': `Basic ${auth}`,
        },
      },
      (res) => {
        let data = '';
        let bytes = 0;
        let aborted = false;
        res.on('data', (chunk) => {
          if (aborted) return;
          bytes += chunk.length;
          if (bytes > MAX_RPC_RESPONSE_BYTES) {
            aborted = true;
            req.destroy(new Error(`RPC response exceeded ${MAX_RPC_RESPONSE_BYTES} bytes`));
            return;
          }
          data += chunk;
        });
        res.on('end', () => {
          if (aborted) return;
          if (res.statusCode === 401) {
            const authErr = new Error('RPC authentication failed (HTTP 401)');
            authErr.statusCode = 401;
            reject(authErr);
            return;
          }
          try {
            const response = JSON.parse(data);
            if (response.error) {
              const rpcError = new Error(response.error.message || 'RPC error');
              rpcError.nodeResponded = true; // the node answered: not a timeout or a lost connection
              rpcError.rpcCode = response.error.code;
              reject(rpcError);
            } else {
              resolve(response.result);
            }
          } catch (error) {
            reject(new Error(`Failed to parse RPC response: ${data.slice(0, 120)}`));
          }
        });
      }
    );

    req.on('timeout', () => { req.destroy(new Error('RPC timeout')); });
    req.on('error', (error) => { reject(new Error(`RPC request failed: ${error.message}`)); });
    req.write(requestBody);
    req.end();
  });
}

async function callZebraRPC(method, params = [], { timeout = 8000 } = {}) {
  const rpcUrl = process.env.ZEBRA_RPC_URL || 'http://127.0.0.1:18232';
  const requestBody = JSON.stringify({
    jsonrpc: '1.0',
    id: 'zcash-explorer',
    method,
    params,
  });
  const url = new URL(rpcUrl);

  const auth = await getAuth();
  try {
    return await sendRpcRequest({ url, requestBody, auth, timeout });
  } catch (err) {
    if (err?.statusCode === 401) {
      const refreshedAuth = await getAuth({ forceReload: true });
      if (refreshedAuth !== auth) {
        return await sendRpcRequest({ url, requestBody, auth: refreshedAuth, timeout });
      }
    }
    throw err;
  }
}

module.exports = { callZebraRPC, _resetCookieCache };
