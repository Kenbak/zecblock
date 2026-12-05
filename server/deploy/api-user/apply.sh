#!/bin/bash
# Usage (root, on an API host, after api-db-role is in place):
#   apply.sh <api unit> [--deploy-user]
# Prepares the host for running the public API as zecblock-api. Changes
# nothing the running API depends on: the switch itself is switch.sh.
# Idempotent; never prints secret values.
#   --deploy-user  also creates zecblock-deploy, hands it the checkout and
#                  installs the sudo wrapper, so CI deploys without root.
set -euo pipefail
unit="${1:?usage: apply.sh <api unit> [--deploy-user]}"
deploy_user=0; [[ "${2:-}" == --deploy-user ]] && deploy_user=1
here="$(cd "$(dirname "$0")" && pwd)"
CHECKOUT="${CHECKOUT:-/root/cipherscan}"
API_USER=zecblock-api
DEPLOY_USER=zecblock-deploy
say() { printf 'apply: %s\n' "$*"; }

[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }
systemctl cat "$unit" >/dev/null
[[ -s /etc/zecblock/api-db.env ]] || { echo "api-db-role first: /etc/zecblock/api-db.env missing" >&2; exit 1; }
[[ "$(sed -n 's/^DB_USER=//p' /etc/zecblock/api-db.env)" == zecblock_api ]] || { echo "api-db.env is not zecblock_api" >&2; exit 1; }

# 1. The API's own system user. No shell, no home, no other groups.
if ! id "$API_USER" >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$API_USER"
  say "created user $API_USER"
fi

# 2. Secret files the API must not read: root-only, and masked in its
# namespace by 70-unprivileged.conf (InaccessiblePaths). Keep the two lists equal.
SECRETS=(server/api/.env server/bot/.env server/jobs/.env server/indexer/.env server/signals/.env .env .env.local)
for f in "${SECRETS[@]}"; do
  [[ -e "$CHECKOUT/$f" ]] || continue
  chown root:root "$CHECKOUT/$f"; chmod 0600 "$CHECKOUT/$f"
done
chmod 0700 /etc/zecblock; chmod 0600 /etc/zecblock/api-db.env
say "secret files root 0600: $(cd "$CHECKOUT" && ls -d "${SECRETS[@]}" 2>/dev/null | tr '\n' ' ')"
# Anything else git ignores that others could read is listed for review.
others="$(cd "$CHECKOUT" && git -c safe.directory="$CHECKOUT" ls-files --others --ignored --exclude-standard --directory \
  | while read -r p; do [[ -f "$p" ]] && (( 8#$(stat -c %a "$p") & 4 )) && echo "$p"; done || true)"
[[ -z "$others" ]] || say "REVIEW world-readable ignored files: $(echo "$others" | tr '\n' ' ')"

# 3. API settings without the writer login (systemd reads it as root).
node="$(systemctl show -p ExecStart --value "$unit" | sed -n 's/.*path=\([^ ;]*\).*/\1/p' | head -1)"
"${node:-node}" "$here/split-env.js" "$CHECKOUT/server/api/.env" /etc/zecblock/api-db.env /etc/zecblock/api.env
chown root:root /etc/zecblock/api.env; chmod 0600 /etc/zecblock/api.env

# 4. Writable state: the compact-block cache moves out of the checkout.
install -d -o "$API_USER" -g "$API_USER" -m 0750 /var/lib/zecblock-api
if [[ -d "$CHECKOUT/server/cache/compact-blocks" && ! -e /var/lib/zecblock-api/compact-blocks ]]; then
  cp -a "$CHECKOUT/server/cache/compact-blocks" /var/lib/zecblock-api/compact-blocks
  say "copied compact-block cache ($(du -sh /var/lib/zecblock-api/compact-blocks | cut -f1))"
fi
chown -R "$API_USER:$API_USER" /var/lib/zecblock-api

# 5. Job state the API serves becomes readable by group zecblock-api.
for job in cipherscan-subsidy-allocations cipherscan-subsidy-allocations-health cipherscan-attestations cipherscan-canary-report; do
  systemctl cat "$job.service" >/dev/null 2>&1 || continue
  install -d -m 0755 "/etc/systemd/system/$job.service.d"
  install -m 0644 "$here/50-api-readable-state.conf" "/etc/systemd/system/$job.service.d/50-api-readable-state.conf"
  say "group-readable state for $job"
done
systemctl daemon-reload

# 6. Root's git commands keep working once the checkout has another owner.
git config --system --get-all safe.directory 2>/dev/null | grep -qx "$CHECKOUT" \
  || git config --system --add safe.directory "$CHECKOUT"

if [[ $deploy_user == 1 ]]; then
  # 7. CI deploy user: owns the checkout (not the secrets), may traverse /root,
  # and reaches systemd/PostgreSQL only through the wrapper.
  if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
    useradd --system --user-group --create-home --home-dir "/var/lib/$DEPLOY_USER" --shell /bin/bash "$DEPLOY_USER"
    say "created user $DEPLOY_USER"
  fi
  setfacl -m "u:$DEPLOY_USER:x" /root
  chown -R "$DEPLOY_USER:$DEPLOY_USER" "$CHECKOUT"
  for f in "${SECRETS[@]}"; do [[ -e "$CHECKOUT/$f" ]] && chown root:root "$CHECKOUT/$f"; done
  # The CI key from root's authorized_keys, restricted (no forwarding, no pty).
  home="/var/lib/$DEPLOY_USER"
  install -d -o "$DEPLOY_USER" -g "$DEPLOY_USER" -m 0700 "$home/.ssh"
  key="$(grep -E ' github-actions-deploy$' /root/.ssh/authorized_keys | head -1 || true)"
  [[ -n "$key" ]] || { echo "no 'github-actions-deploy' key in /root/.ssh/authorized_keys" >&2; exit 1; }
  printf 'restrict %s\n' "${key#restrict }" > "$home/.ssh/authorized_keys"
  chown "$DEPLOY_USER:$DEPLOY_USER" "$home/.ssh/authorized_keys"; chmod 0600 "$home/.ssh/authorized_keys"
  also="$(sed -n 's/^ALSO_RESTART=//p' /etc/zecblock/deploy.env 2>/dev/null || true)"
  printf 'SERVICE=%s\nALSO_RESTART=%s\nCHECKOUT=%s\nAPI_USER=%s\n' "$unit" "${ALSO_RESTART:-$also}" "$CHECKOUT" "$API_USER" > /etc/zecblock/deploy.env
  chmod 0644 /etc/zecblock/deploy.env
  install -m 0755 -o root -g root "$here/zecblock-deploy-priv" /usr/local/sbin/zecblock-deploy-priv
  tmp="$(mktemp)"
  printf '%s ALL=(root) NOPASSWD: /usr/local/sbin/zecblock-deploy-priv\n' "$DEPLOY_USER" > "$tmp"
  visudo -cf "$tmp" >/dev/null
  install -m 0440 -o root -g root "$tmp" /etc/sudoers.d/zecblock-deploy; rm -f "$tmp"
  say "deploy user ready (unit $unit, also restart: ${ALSO_RESTART:-$also})"
fi
say "done; next: switch.sh $unit"
