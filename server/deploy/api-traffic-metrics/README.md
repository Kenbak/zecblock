# API traffic metrics

`server/api/abuse-guards.js` counts outside API requests (totals, address
lookups, service-key use, 429/503 rejections, requests in flight, and for the
last minute the number of distinct client networks and the busiest network's
share). With `API_METRICS_TEXTFILE` set it writes them every 15 seconds in
Prometheus text format. No IP, network prefix, path or key is written; client
networks (/24 or /48) are counted in memory for the current minute only.

## Install on an API host (root)

```sh
install -D -m 0644 server/deploy/api-traffic-metrics/70-traffic-metrics.conf \
  /etc/systemd/system/zcash-api-mainnet.service.d/70-traffic-metrics.conf
systemctl daemon-reload
systemctl restart zcash-api-mainnet.service
sleep 20 && cat /run/zecblock-api/zecblock_api.prom
```

The fleet's `zecblock-host-textfile` (zecblock-rust `deploy/monitoring`)
copies the file into `/var/lib/prometheus/node-exporter/` every minute, and
the fleet alert rules fire on traffic spikes, sustained rejections and stale
metrics.

## Limits (environment, defaults)

| Variable | Default | Applies to |
|---|---|---|
| `API_MAX_IN_FLIGHT` | 400 | Simultaneous outside requests; past it, 503 + `Retry-After: 5` |
| `ADDRESS_RATE_LIMIT_MAX` | 120 / min | Address lookups per outside IP |
| `SERVICE_RATE_LIMIT_MAX` | 6000 / min | All requests per service key |
| `SERVICE_ADDRESS_RATE_LIMIT_MAX` | 1500 / min | Address lookups per service key |
| `API_SPIKE_LOG_PER_MINUTE` | 6000 | Logs one summary line for a minute at or above this |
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
