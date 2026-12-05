#!/bin/bash
# Usage (root): rollback.sh <api unit>. Returns the API to root (still on the
# zecblock_api database login from 60-db-role.conf). Job drop-ins and users stay.
set -euo pipefail
unit="${1:?usage: rollback.sh <api unit>}"
rm -f "/etc/systemd/system/$unit.d/70-unprivileged.conf"
systemctl daemon-reload
systemctl restart "$unit"
echo "rollback: $unit restarted without 70-unprivileged.conf (user: $(systemctl show -p User --value "$unit" || true)root)"
