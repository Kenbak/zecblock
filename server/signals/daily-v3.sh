#!/usr/bin/env bash
set -euo pipefail

cd /root/cipherscan
export NODE_PATH="${NODE_PATH:-/root/cipherscan/server/api/node_modules}"
exec /usr/bin/node server/signals/paper-trade.js
