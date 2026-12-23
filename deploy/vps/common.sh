# shellcheck shell=bash
# Shared by the scripts in this folder. Load it with: . "$(dirname "$(readlink -f "$0")")/common.sh"

APP_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)"
ENV_FILE="${ORDER_DESK_ENV:-/etc/order-desk/env}"
APP_USER="${ORDER_DESK_USER:-orderdesk}"
SERVICE=order-desk

die() {
  echo "$*" >&2
  exit 1
}

# The settings the service runs with, so the scripts never guess where the database is.
load_env() {
  if [ -r "$ENV_FILE" ]; then
    set -a
    . "$ENV_FILE"
    set +a
  fi
  [ -n "${GIFTCITY_DATA_DIR:-}" ] || die "GIFTCITY_DATA_DIR is not set. Check $ENV_FILE, and who may read it."
}

# Runs a command as the app's user, so no file in the data or code folder ends up owned by root.
as_app() {
  if [ "$(id -un)" = "$APP_USER" ]; then "$@"; else sudo -u "$APP_USER" -H "$@"; fi
}

http_status() {
  curl -s -o /dev/null -m 5 -w '%{http_code}' "$1" || true
}

# healthy <port> [seconds]: the web app is served, and the API answers and asks for a sign-in.
healthy() {
  local base="http://127.0.0.1:$1" _
  for _ in $(seq 1 "${2:-30}"); do
    if [ "$(http_status "$base/")" = 200 ] && [ "$(http_status "$base/api/auth/me")" = 401 ]; then return 0; fi
    sleep 1
  done
  return 1
}

service_healthy() {
  healthy "${PORT:-3001}" 60 && systemctl is-active --quiet "$SERVICE"
}

# stage_copy <file>: copies a database into the data folder and checks it, before anything live is touched.
# Sets INCOMING.
stage_copy() {
  INCOMING="$GIFTCITY_DATA_DIR/incoming.sqlite"
  rm -f "$INCOMING" "$INCOMING-wal" "$INCOMING-shm"
  install -m 600 -o "$APP_USER" -g "$APP_USER" "$1" "$INCOMING"
  as_app node "$APP_DIR/deploy/vps/backup-db.mjs" --check "$INCOMING"
}

# put_database <checked copy in the data folder>: makes it the live database. The service must be stopped.
# The database it replaces is moved aside, not deleted.
put_database() {
  local aside name
  aside="$GIFTCITY_DATA_DIR/replaced-$(date -u +%Y%m%d-%H%M%S)"
  as_app mkdir -p "$aside"
  # The -wal and -shm files belong to the old database. Left beside the new one, they would damage it.
  for name in giftcity.sqlite giftcity.sqlite-wal giftcity.sqlite-shm; do
    if [ -e "$GIFTCITY_DATA_DIR/$name" ]; then as_app mv "$GIFTCITY_DATA_DIR/$name" "$aside/"; fi
  done
  as_app mv "$1" "$GIFTCITY_DATA_DIR/giftcity.sqlite"
  echo "The database that was there is kept in $aside"
}
