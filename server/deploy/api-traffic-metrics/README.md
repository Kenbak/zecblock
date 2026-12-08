# API traffic metrics

`server/api/abuse-guards.js` counts outside API requests (totals, address
lookups, service-key use, 429/503 rejections, requests in flight, and for the
last minute the number of distinct client networks and the busiest network's
share). With `API_METRICS_TEXTFILE` set it writes them every 15 seconds in
Prometheus text format. No IP, network prefix, path or key is written; client
networks (/24 or /48) and a few shortened User-Agent strings per network are
kept in memory for the current minute only. Only a busy minute writes them to
the journal (see `API_SPIKE_LOG_PER_MINUTE`), so abusive scrapers can be
identified; normal minutes record nothing about callers.

## Install on an API host (root)

```sh
install -D -m 0644 server/deploy/api-traffic-metrics/70-traffic-metrics.conf \
  /etc/systemd/system/zcash-api-mainnet.service.d/70-traffic-metrics.conf
systemctl daemon-reload
systemctl restart zcash-api-mainnet.service
sleep 20 && cat /run/zecblock-api-mainnet/zecblock_api.prom
```

The fleet's `zecblock-host-textfile` (zecblock-rust `deploy/monitoring`)
copies the file into `/var/lib/prometheus/node-exporter/` every minute, and
the fleet alert rules fire on traffic spikes, sustained rejections and stale
metrics.

## Limits (environment, defaults)

| Variable | Default | Applies to |
|---|---|---|
| `API_MAX_IN_FLIGHT` | 400 | Simultaneous outside requests; past it, 503 + `Retry-After: 5` |
| `API_MAX_IN_FLIGHT_PER_NETWORK` | 48 | Simultaneous requests from one client network (/24 or /48); service keys excluded |
| `API_HEADERS_TIMEOUT_MS` / `API_REQUEST_TIMEOUT_MS` | 15000 / 30000 | Time allowed to receive headers / the whole request |
| `API_SOCKET_IDLE_TIMEOUT_MS` | 120000 | Closes a connection with no traffic either way (e.g. a client that stops reading) |
| `ADDRESS_RATE_LIMIT_MAX` | 120 / min | Address lookups per outside IP |
| `SERVICE_RATE_LIMIT_MAX` | 30000 / min | All requests per service key |
| `SERVICE_ADDRESS_RATE_LIMIT_MAX` | 6000 / min | Address lookups per service key |
| `SERVICE_KEY_LIMITS` | none | Per-key overrides: `<8-char key id>:<all>:<address>,...` (key id = first 8 hex of the key's SHA-256) |
| `API_SPIKE_LOG_PER_MINUTE` | 2500 | Logs one `[traffic] busy minute` line of totals for a minute at or above this |
| `API_LOG_TOP_NETWORKS` | off | `true` adds the three busiest client networks (/24 or /48, never full IPs) and each one's main User-Agent (80 characters) to that line. Turn on only temporarily to identify an abusive client; when off, User-Agents are not kept even in memory |
| `API_REJECTION_LOG_PER_MINUTE` | 200 | Also writes that line (as `rejecting minute`) when a minute has at least this many 429/503 rejections (with per-network rejection counts when `API_LOG_TOP_NETWORKS=true`) |
| `RATE_LIMIT_MAX_REQUESTS` | 600 / min | Existing per-IP limit for all requests |

Internal v1 adapter calls (loopback, internal service key, no
`X-Forwarded-For`) are not limited or counted. Defaults come from twelve hours
of mainnet journal data on 2026-12-07: about 1,300 logged requests per minute
(p99 1,909, max 3,455) and at most 662 `/v1/addresses` lookups per minute,
against 11,000–27,000 per minute during the December 5–6 spikes.

## Roll back

```sh
rm /etc/systemd/system/zcash-api-mainnet.service.d/70-traffic-metrics.conf
systemctl daemon-reload && systemctl restart zcash-api-mainnet.service
```
