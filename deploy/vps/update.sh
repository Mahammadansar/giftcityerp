#!/usr/bin/env bash
# Takes the latest code, builds it, restarts, and checks it. If anything fails, the old code and database come back.
# The app is stopped while this runs, a few minutes, so run it outside office hours.
#   sudo bash /opt/order-desk/deploy/vps/update.sh
#   sudo bash /opt/order-desk/deploy/vps/update.sh --test-rollback    updates, then goes back on purpose
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"

build() {
  # --include=dev: the build needs TypeScript and Vite.
  as_app npm ci --include=dev --no-audit --no-fund && as_app npm run build
}

# Every step is inside functions, because git replaces this file while it runs.
main() {
  [ "$(id -u)" = 0 ] || die "Run this with sudo."
  local rehearse=0 old new copy changed_database=0
  if [ "${1:-}" = "--test-rollback" ]; then rehearse=1; fi
  load_env
  cd "$APP_DIR"

  old="$(as_app git rev-parse HEAD)"
  as_app git fetch --quiet origin "${UPDATE_BRANCH:-main}"
  new="$(as_app git rev-parse FETCH_HEAD)"
  if [ "$old" = "$new" ] && [ "$rehearse" = 0 ]; then
    echo "Already up to date."
    return 0
  fi

  # A dropped SSH connection must not stop this half way.
  trap '' HUP
  systemctl stop "$SERVICE"
  copy="${BACKUP_DIR:-/var/backups/order-desk}/before-update-$(date -u +%Y%m%d-%H%M%S).sqlite"
  if ! as_app node deploy/vps/backup-db.mjs "$GIFTCITY_DATA_DIR/giftcity.sqlite" "$copy"; then
    systemctl start "$SERVICE"
    die "The backup failed, so nothing was changed."
  fi

  # Database upgrades run when the app starts, so from the start onwards a rollback also restores the database.
  if as_app git merge --quiet --ff-only "$new" && build && changed_database=1 && systemctl start "$SERVICE" &&
    [ "$rehearse" = 0 ] && service_healthy; then
    echo "Updated ${old:0:7} to ${new:0:7}."
    return 0
  fi

  echo "Going back to ${old:0:7}." >&2
  systemctl stop "$SERVICE" || true
  as_app git reset --quiet --hard "$old"
  build
  if [ "$changed_database" = 1 ]; then
    stage_copy "$copy"
    put_database "$INCOMING"
  fi
  systemctl start "$SERVICE"
  service_healthy || die "The old version did not start either. Read: sudo journalctl -u $SERVICE -n 50. The database copy is $copy"
  die "The update was undone. The old version is running."
}

main "$@"
exit
