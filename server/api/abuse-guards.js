'use strict';

// Abuse guards for the public API, in front of the routes:
//
// 1. Caps on simultaneous requests: per client network (/24 or /48) so one
//    caller cannot hold every slot, then overall. Past either the API answers
//    503 with Retry-After instead of slowing down for everyone. Service keys
//    count only against the overall cap. Slow uploads are bounded by the HTTP
//    server's request timeouts (server.js).
// 2. A tighter per-IP limit on address lookups, the most expensive public
//    route family (/api/address/*, /v1/addresses/*).
// 3. Finite limits for service keys, which skip the per-IP limiter: one for
//    all requests and one for address lookups, counted per key, with per-key
//    overrides in SERVICE_KEY_LIMITS ("<key id>:<all>:<address>,...").
// 4. Traffic counters for alerting. They hold totals only. Client networks
//    (IPv4 /24, IPv6 /48, never full IPs) are counted in memory for the
//    current minute, then discarded. A busy or heavily rejecting minute logs
//    one [traffic] line of totals. Naming the three busiest networks and
//    their main User-Agent is off by default; API_LOG_TOP_NETWORKS=true turns
//    it on temporarily to identify an abusive client. With it off, User-Agent
//    strings are not even kept in memory. The Prometheus file never names a
//    network or agent.
//
// Internal v1 adapter calls (the API calling its own legacy handlers over
// loopback with the internal service key) are not counted by any guard, so a
// single outside request is never counted several times.

const crypto = require('node:crypto');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const rateLimit = require('express-rate-limit');
const { isKnownServiceKey } = require('./service-auth');

const ADDRESS_PATH = /^\/(?:api\/address|v1\/addresses)(?:\/|$)/;
const HEALTH_PATH = /^\/health(?:\/|$)/;
// Latency histogram buckets in seconds, and the cap on distinct route patterns.
const LATENCY_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
const MAX_ROUTES = 150;

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseServiceKeyLimits(value) {
  const limits = {};
  for (const entry of String(value || '').split(',')) {
    const match = entry.trim().match(/^([0-9a-f]{8}):(\d+):(\d+)$/);
    if (match) limits[match[1]] = { all: Number(match[2]), address: Number(match[3]) };
  }
  return limits;
}

function readGuardConfig(env = process.env) {
  return {
    maxInFlight: positiveInt(env.API_MAX_IN_FLIGHT, 400),
    maxInFlightPerNetwork: positiveInt(env.API_MAX_IN_FLIGHT_PER_NETWORK, 48),
    addressPerIpPerMinute: positiveInt(env.ADDRESS_RATE_LIMIT_MAX, 120),
    servicePerMinute: positiveInt(env.SERVICE_RATE_LIMIT_MAX, 30000),
    serviceAddressPerMinute: positiveInt(env.SERVICE_ADDRESS_RATE_LIMIT_MAX, 6000),
    serviceKeyLimits: parseServiceKeyLimits(env.SERVICE_KEY_LIMITS),
    spikeLogPerMinute: positiveInt(env.API_SPIKE_LOG_PER_MINUTE, 2500),
    rejectionLogPerMinute: positiveInt(env.API_REJECTION_LOG_PER_MINUTE, 200),
    logTopNetworks: env.API_LOG_TOP_NETWORKS === 'true',
    metricsTextfile: env.API_METRICS_TEXTFILE || '',
  };
}

function serviceKeyId(key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 8);
}

function expandIPv6(value) {
  const [head, tail = ''] = value.split('::');
  const left = head ? head.split(':') : [];
  const right = value.includes('::') ? (tail ? tail.split(':') : []) : [];
  const missing = 8 - left.length - right.length;
  return [...left, ...Array(Math.max(missing, 0)).fill('0'), ...right].map((part) => part.padStart(4, '0').toLowerCase());
}

// IPv4 /24 or IPv6 /48, used only in memory.
function ipPrefix(ip) {
  const value = String(ip || '').replace(/^::ffff:(?=\d)/i, '').replace(/%.*$/, '');
  if (net.isIPv4(value)) return value.split('.').slice(0, 3).join('.');
  if (net.isIPv6(value)) return expandIPv6(value).slice(0, 3).join(':');
  return 'unknown';
}

// Appended to rate-limit messages so builders who need more can reach us.
const RATE_LIMIT_CONTACT = 'Need higher limits for a project? Contact @zecblock on X (https://x.com/zecblock) or open an issue at https://github.com/Kenbak/zecblock/issues.';

const MAX_AGENTS_PER_NETWORK = 5;

function shortAgent(value) {
  const text = String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return text ? text.slice(0, 80) : '(none)';
}

function networkLabel(prefix) {
  if (prefix === 'unknown') return prefix;
  return prefix.includes(':') ? `${prefix}::/48` : `${prefix}.0/24`;
}

function createRequestClassifier(serviceKeys) {
  return (req) => {
    const key = req.headers['x-service-key'];
    const hasServiceKey = isKnownServiceKey(key, serviceKeys);
    // Caddy always adds X-Forwarded-For, so a request without it reached the
    // API directly over loopback: only our own processes can do that.
    const internal = hasServiceKey
      && req.headers['x-cipherscan-internal'] === 'v1-adapter'
      && !req.headers['x-forwarded-for'];
    return {
      internal,
      serviceKeyId: hasServiceKey ? serviceKeyId(key) : null,
      address: ADDRESS_PATH.test(req.path),
      health: HEALTH_PATH.test(req.path),
    };
  };
}

function createTrafficStats({ now = () => Date.now(), collectAgents = true } = {}) {
  const totals = { requests: 0, address: 0, service: 0, rejected429: 0, rejected503: 0, status2xx: 0, status3xx: 0, status4xx: 0, status5xx: 0 };
  // Per route pattern (e.g. "/v1/transactions/:txhash", never a concrete id):
  // response classes and a latency histogram. Bounded: past MAX_ROUTES distinct
  // patterns, new ones count as "other".
  const routes = new Map();
  let minuteStart = Math.floor(now() / 60000) * 60000;
  let current = freshMinute();
  let last = summarize(current);

  function freshMinute() {
    return { requests: 0, address: 0, rejected: 0, service: new Map(), prefixes: new Map() };
  }

  function summarize(minute) {
    const outside = minute.requests - [...minute.service.values()].reduce((a, b) => a + b, 0);
    const ranked = [...minute.prefixes.entries()].sort((a, b) => b[1].count - a[1].count);
    const top = ranked.length ? ranked[0][1].count : 0;
    return {
      requests: minute.requests,
      address: minute.address,
      rejected: minute.rejected,
      service: Object.fromEntries(minute.service),
      distinctPrefixes: minute.prefixes.size,
      topPrefixShare: outside > 0 ? Number((top / outside).toFixed(3)) : 0,
      // For the busy-minute journal line only; never exported.
      topNetworks: ranked.slice(0, 3).map(([prefix, entry]) => ({
        network: networkLabel(prefix),
        requests: entry.count,
        rejected: entry.rejected,
        agent: [...entry.agents.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '(none)',
      })),
    };
  }

  function roll() {
    const start = Math.floor(now() / 60000) * 60000;
    if (start === minuteStart) return;
    last = summarize(current);
    current = freshMinute();
    minuteStart = start;
  }

  function recordRoute(route, method, status, seconds) {
    // Same character set the host relay allowlists, so one odd pattern can never invalidate the file.
    let key = typeof route === 'string' && route ? route.replace(/[^A-Za-z0-9_:/.*()-]/g, '_').slice(0, 96) : 'unmatched';
    // One slot stays reserved for "other", so the total never exceeds MAX_ROUTES.
    if (!routes.has(key) && key !== 'other' && routes.size >= MAX_ROUTES - 1) key = 'other';
    let entry = routes.get(key);
    if (!entry) {
      entry = { classes: new Map(), buckets: new Array(LATENCY_BUCKETS.length).fill(0), count: 0, sum: 0 };
      routes.set(key, entry);
    }
    const verb = method === 'GET' || method === 'POST' || method === 'HEAD' ? method : 'OTHER';
    const cls = `${verb} ${Math.floor(status / 100)}xx`;
    entry.classes.set(cls, (entry.classes.get(cls) || 0) + 1);
    if (Number.isFinite(seconds) && seconds >= 0) {
      entry.count += 1;
      entry.sum += seconds;
      for (let i = 0; i < LATENCY_BUCKETS.length; i += 1) if (seconds <= LATENCY_BUCKETS[i]) entry.buckets[i] += 1;
    }
  }

  function record({ status, address, serviceKeyId: keyId, ip, userAgent, route, method, seconds }) {
    roll();
    if (route !== undefined || seconds !== undefined) recordRoute(route, method, status, seconds);
    totals.requests += 1;
    current.requests += 1;
    if (address) { totals.address += 1; current.address += 1; }
    if (keyId) {
      totals.service += 1;
      current.service.set(keyId, (current.service.get(keyId) || 0) + 1);
    } else {
      const prefix = ipPrefix(ip);
      let entry = current.prefixes.get(prefix);
      if (!entry) { entry = { count: 0, rejected: 0, agents: new Map() }; current.prefixes.set(prefix, entry); }
      entry.count += 1;
      if (status === 429 || status === 503) entry.rejected += 1;
      if (collectAgents) {
        const agent = shortAgent(userAgent);
        if (entry.agents.has(agent) || entry.agents.size < MAX_AGENTS_PER_NETWORK) {
          entry.agents.set(agent, (entry.agents.get(agent) || 0) + 1);
        }
      }
    }
    if (status === 429 || status === 503) current.rejected += 1;
    if (status === 429) totals.rejected429 += 1;
    if (status === 503) totals.rejected503 += 1;
    const bucket = `status${Math.floor(status / 100)}xx`;
    if (bucket in totals) totals[bucket] += 1;
  }

  function lastMinute() {
    roll();
    return last;
  }

  return { record, lastMinute, totals, routes };
}

function renderPrometheus(stats, inFlight) {
  const t = stats.totals;
  const m = stats.lastMinute();
  const lines = [
    '# HELP zecblock_api_requests_total Outside API requests handled since start (internal adapter calls excluded).',
    '# TYPE zecblock_api_requests_total counter',
    `zecblock_api_requests_total ${t.requests}`,
    `zecblock_api_address_requests_total ${t.address}`,
    `zecblock_api_service_key_requests_total ${t.service}`,
    ...['2xx', '3xx', '4xx', '5xx'].map((c) => `zecblock_api_responses_total{class="${c}"} ${t[`status${c}`]}`),
    `zecblock_api_rejected_total{reason="rate_limited"} ${t.rejected429}`,
    `zecblock_api_rejected_total{reason="busy"} ${t.rejected503}`,
    '# HELP zecblock_api_in_flight Outside requests being handled now.',
    '# TYPE zecblock_api_in_flight gauge',
    `zecblock_api_in_flight ${inFlight()}`,
    '# HELP zecblock_api_last_minute_requests Outside requests in the last complete minute.',
    '# TYPE zecblock_api_last_minute_requests gauge',
    `zecblock_api_last_minute_requests ${m.requests}`,
    `zecblock_api_last_minute_address_requests ${m.address}`,
    `zecblock_api_last_minute_distinct_networks ${m.distinctPrefixes}`,
    `zecblock_api_last_minute_top_network_share ${m.topPrefixShare}`,
    ...Object.entries(m.service).map(([id, count]) => `zecblock_api_last_minute_service_key_requests{key_id="${id}"} ${count}`),
    `zecblock_api_metrics_updated_seconds ${Math.floor(Date.now() / 1000)}`,
  ];
  if (stats.routes && stats.routes.size) {
    const label = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const reqs = ['# HELP zecblock_api_route_requests_total Outside requests per route pattern, method and status class.', '# TYPE zecblock_api_route_requests_total counter'];
    const hist = ['# HELP zecblock_api_route_duration_seconds Response time per route pattern.', '# TYPE zecblock_api_route_duration_seconds histogram'];
    for (const [route, e] of stats.routes) {
      const r = label(route);
      for (const [cls, n] of e.classes) {
        const [method, statusClass] = cls.split(' ');
        reqs.push(`zecblock_api_route_requests_total{route="${r}",method="${method}",class="${statusClass}"} ${n}`);
      }
      LATENCY_BUCKETS.forEach((le, i) => hist.push(`zecblock_api_route_duration_seconds_bucket{route="${r}",le="${le}"} ${e.buckets[i]}`));
      hist.push(`zecblock_api_route_duration_seconds_bucket{route="${r}",le="+Inf"} ${e.count}`);
      hist.push(`zecblock_api_route_duration_seconds_sum{route="${r}"} ${Number(e.sum.toFixed(6))}`);
      hist.push(`zecblock_api_route_duration_seconds_count{route="${r}"} ${e.count}`);
    }
    lines.push(...reqs, ...hist);
  }
  return `${lines.join('\n')}\n`;
}

function writeTextfileAtomic(file, content) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, content, { mode: 0o644 });
  // The service umask (0027) would leave 0640; the root-run relay has no
  // CAP_DAC_OVERRIDE, so the file must be world-readable. It holds totals only.
  fs.chmodSync(tmp, 0o644);
  fs.renameSync(tmp, file);
}

// The matched Express route pattern ("/v1/blocks/:height"), never the concrete
// URL, so ids, hashes and addresses never become labels. Requests answered
// before routing (rate limited, busy) or by no route are grouped.
function routePattern(req, res) {
  const pattern = req.route && req.route.path;
  if (typeof pattern === 'string') return `${req.baseUrl || ''}${pattern}`;
  if (Array.isArray(pattern)) {
    // app.get(['/a/:x', '/b/:x'], ...): pick the pattern whose static prefix matches.
    const rel = (req.originalUrl || req.url || '').split('?')[0].slice((req.baseUrl || '').length);
    const hit = pattern.find((p) => typeof p === 'string' && rel.startsWith(p.split(':')[0]));
    return hit ? `${req.baseUrl || ''}${hit}` : 'other';
  }
  if (pattern) return 'other';
  if (res.statusCode === 429 || res.statusCode === 503) return 'rejected';
  return 'unmatched';
}

function installAbuseGuards(app, { serviceKeys, reject, config = readGuardConfig(), logger = console, stats = createTrafficStats({ collectAgents: Boolean(config.logTopNetworks) }) }) {
  const classify = createRequestClassifier(serviceKeys);
  let inFlight = 0;

  // Classify once and count every outside request when its response finishes.
  app.use((req, res, next) => {
    const kind = classify(req);
    req.abuseGuard = kind;
    if (kind.internal) return next();
    const started = process.hrtime.bigint();
    res.on('finish', () => stats.record({
      status: res.statusCode,
      address: kind.address,
      serviceKeyId: kind.serviceKeyId,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      route: routePattern(req, res),
      method: req.method,
      seconds: Number(process.hrtime.bigint() - started) / 1e9,
    }));
    return next();
  });

  // 1. Simultaneous-request caps: per client network, then overall.
  const inFlightByNetwork = new Map();
  app.use((req, res, next) => {
    const kind = req.abuseGuard;
    if (kind.internal || kind.health) return next();
    const network = kind.serviceKeyId ? null : ipPrefix(req.ip);
    const networkCount = network ? (inFlightByNetwork.get(network) || 0) : 0;
    if (inFlight >= config.maxInFlight || (network && networkCount >= config.maxInFlightPerNetwork)) {
      res.set('Retry-After', '5');
      return reject(req, res, 503, 'The API is busy. Please retry in a few seconds.');
    }
    inFlight += 1;
    if (network) inFlightByNetwork.set(network, networkCount + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      inFlight -= 1;
      if (network) {
        const left = (inFlightByNetwork.get(network) || 1) - 1;
        if (left > 0) inFlightByNetwork.set(network, left);
        else inFlightByNetwork.delete(network);
      }
    };
    res.on('finish', release);
    res.on('close', release);
    return next();
  });

  const tooMany = (detail) => (req, res) => reject(req, res, 429, detail);

  // 2. Address lookups per outside IP (service keys are limited below).
  app.use(rateLimit({
    windowMs: 60 * 1000,
    max: config.addressPerIpPerMinute,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => !req.abuseGuard.address || req.abuseGuard.internal || Boolean(req.abuseGuard.serviceKeyId),
    handler: tooMany(`Too many address lookups, please slow down. ${RATE_LIMIT_CONTACT}`),
  }));

  // 3. Service keys: finite, per key.
  app.use(rateLimit({
    windowMs: 60 * 1000,
    max: (req) => config.serviceKeyLimits[req.abuseGuard.serviceKeyId]?.all ?? config.servicePerMinute,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: (req) => `svc:${req.abuseGuard.serviceKeyId}`,
    skip: (req) => !req.abuseGuard.serviceKeyId || req.abuseGuard.internal,
    handler: tooMany('Service key request limit reached.'),
  }));
  app.use(rateLimit({
    windowMs: 60 * 1000,
    max: (req) => config.serviceKeyLimits[req.abuseGuard.serviceKeyId]?.address ?? config.serviceAddressPerMinute,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: (req) => `svc-address:${req.abuseGuard.serviceKeyId}`,
    skip: (req) => !req.abuseGuard.serviceKeyId || req.abuseGuard.internal || !req.abuseGuard.address,
    handler: tooMany('Service key address lookup limit reached.'),
  }));

  // 4. Publish counters for Prometheus and log one summary line per busy minute.
  let lastLoggedMinute = null;
  const logBusyMinute = () => {
    const minute = stats.lastMinute();
    const busy = minute.requests >= config.spikeLogPerMinute;
    const rejecting = (minute.rejected || 0) >= (config.rejectionLogPerMinute ?? Infinity);
    if ((!busy && !rejecting) || lastLoggedMinute === minute) return;
    lastLoggedMinute = minute;
    const named = config.logTopNetworks
      ? ` top_networks=[${(minute.topNetworks || []).map((n) => `${n.network} requests=${n.requests} rejected=${n.rejected ?? 0} agent=${JSON.stringify(n.agent)}`).join('; ')}]`
      : '';
    logger.warn(`[traffic] ${busy ? 'busy' : 'rejecting'} minute: requests=${minute.requests} address=${minute.address} rejected=${minute.rejected ?? 0} networks=${minute.distinctPrefixes} top_network_share=${minute.topPrefixShare} service_keys=${JSON.stringify(minute.service)}${named}`);
  };
  const timer = setInterval(() => {
    logBusyMinute();
    if (config.metricsTextfile) {
      try {
        writeTextfileAtomic(config.metricsTextfile, renderPrometheus(stats, () => inFlight));
      } catch (error) {
        logger.warn(`[traffic] could not write metrics textfile: ${error.code || error.message}`);
      }
    }
  }, 15 * 1000);
  timer.unref();

  return { stats, inFlight: () => inFlight, inFlightNetworks: () => inFlightByNetwork.size, logBusyMinute, stop: () => clearInterval(timer) };
}

// Bounds slow clients so a held request cannot keep a slot for long:
// headersTimeout/requestTimeout cover receiving the request; the socket
// timeout closes a connection with no traffic in either direction (a client
// that stops reading a large response). Streams that keep sending data are
// not affected.
function applyServerTimeouts(server, env = process.env) {
  server.headersTimeout = positiveInt(env.API_HEADERS_TIMEOUT_MS, 15000);
  server.requestTimeout = positiveInt(env.API_REQUEST_TIMEOUT_MS, 30000);
  server.timeout = positiveInt(env.API_SOCKET_IDLE_TIMEOUT_MS, 120000);
  return server;
}

module.exports = { RATE_LIMIT_CONTACT, routePattern, LATENCY_BUCKETS, MAX_ROUTES, installAbuseGuards, applyServerTimeouts, readGuardConfig, parseServiceKeyLimits, createTrafficStats, renderPrometheus, writeTextfileAtomic, ipPrefix, serviceKeyId };
