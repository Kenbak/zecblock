'use strict';

// Browser cross-origin policy for the public API.
//
// Public chain data is readable from any website, as on other explorers'
// APIs: GET and HEAD requests (and their preflights) from an unlisted origin
// get `Access-Control-Allow-Origin: *` without credentials. Our own domains,
// listed partner pages, CORS_ORIGINS and browser extensions keep the reflected
// origin with credentials, and are the only browser origins that may make
// other requests (POST and friends), except to the paths in `openPostPaths`;
// any other origin gets a 403.
//
// CORS is not abuse protection: non-browser clients send no Origin header at
// all. The rate limiter bounds usage.

const READ_METHODS = new Set(['GET', 'HEAD']);
const EXTENSION_SCHEMES = ['chrome-extension://', 'moz-extension://', 'safari-web-extension://'];

function corsRequestMethod(req) {
  if (req.method !== 'OPTIONS') return String(req.method || '').toUpperCase();
  return String(req.headers['access-control-request-method'] || '').toUpperCase();
}

// `openPostPaths` lists exact paths that any origin may POST to, without
// credentials: transaction broadcast, for web wallets, and the Testnet faucet,
// for the post-quantum try-it widget (packages/bonsai) on other websites. Both
// take only public data (a signed transaction, an address) and are rate limited.
function createCorsOptionsDelegate({ allowedOrigins, exposedHeaders = [], onBlocked = () => {}, openPostPaths = [] }) {
  const openPost = new Set(openPostPaths);
  const trusted = new Set(allowedOrigins);
  const isTrusted = (origin) => trusted.has(origin) || EXTENSION_SCHEMES.some((scheme) => origin.startsWith(scheme));

  return (req, callback) => {
    const origin = req.headers.origin;
    if (!origin || isTrusted(origin)) {
      return callback(null, { origin: true, credentials: true, exposedHeaders });
    }
    if (READ_METHODS.has(corsRequestMethod(req))) {
      return callback(null, { origin: '*', credentials: false, methods: ['GET', 'HEAD'], exposedHeaders });
    }
    if (openPost.has(req.path) && corsRequestMethod(req) === 'POST') {
      return callback(null, { origin: '*', credentials: false, methods: ['POST'], allowedHeaders: ['Content-Type'], exposedHeaders });
    }
    onBlocked(req.method, origin);
    return callback(Object.assign(new Error('Not allowed by CORS'), { status: 403 }));
  };
}

module.exports = { createCorsOptionsDelegate };
