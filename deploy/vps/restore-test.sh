#!/usr/bin/env bash
# Proves a backup can be used: starts a second copy of the app on it, in a temporary folder and on another port,
# with WhatsApp off. The live app and database are not touched.
#   sudo bash /opt/order-desk/deploy/vps/restore-test.sh              tests the newest backup
#   sudo bash /opt/order-desk/deploy/vps/restore-test.sh <backup file>
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"
# The backups and the data belong to the app's user, so the test runs as that user.
if [ "$(id -u)" = 0 ] && [ "$APP_USER" != root ]; then exec sudo -u "$APP_USER" -H bash "$(readlink -f "$0")" "$@"; fi
load_env
file="${1:-}"
if [ -z "$file" ]; then file="$(ls -1 "${BACKUP_DIR:-/var/backups/order-desk}"/order-desk-*.sqlite 2>/dev/null | tail -n 1 || true)"; fi
[ -f "$file" ] || die "No backup found. Make one with backup.sh first."
file="$(readlink -f "$file")"
cd "$APP_DIR"

tmp="$(mktemp -d)"
pid=""
finish() {
  if [ -n "$pid" ]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -rf "$tmp"
}
trap finish EXIT

echo "Testing $file"
cp "$file" "$tmp/giftcity.sqlite"
holds="$(node deploy/vps/backup-db.mjs --check "$tmp/giftcity.sqlite")"
echo "It holds $holds"
case "$holds" in "0 companies"*) die "FAILED: the backup has no company in it." ;; esac

port="${RESTORE_TEST_PORT:-3999}"
[ "$(http_status "http://127.0.0.1:$port/")" = 000 ] || die "Port $port is in use. Set RESTORE_TEST_PORT to another."
# WhatsApp stays off: two copies of the app must never share one WhatsApp session.
env GIFTCITY_DATA_DIR="$tmp" PORT="$port" HOST=127.0.0.1 NODE_ENV=production WHATSAPP_PROVIDER=off DEMO_MODE= \
  node server/index.ts >"$tmp/server.log" 2>&1 &
pid=$!

if ! healthy "$port"; then
  cat "$tmp/server.log" >&2
  die "FAILED: the app did not start on this backup."
fi
echo "PASSED: the app starts on this backup and answers."
