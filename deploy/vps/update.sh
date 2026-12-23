#!/usr/bin/env bash
# Takes the latest code, builds it, restarts, and checks it. If anything fails, the old code and database come back.
# Going back needs no network: the old installed packages and pages are set aside, not built again.
# The app is stopped while this runs, a few minutes, so run it outside office hours.
#   sudo bash /opt/order-desk/deploy/vps/update.sh
#   sudo bash /opt/order-desk/deploy/vps/update.sh --test-rollback    updates, then goes back on purpose
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"

build() {
  # --include=dev: the build needs TypeScript and Vite.
  as_app npm ci --include=dev --no-audit --no-fund && as_app npm run build
}

# Where the running version's installed packages and built pages wait while the new one is made.
PREVIOUS=.previous-build

set_aside() {
  local name
  as_app rm -rf "$PREVIOUS" && as_app mkdir "$PREVIOUS" || return 1
  for name in node_modules dist; do
    if [ -e "$name" ]; then as_app mv "$name" "$PREVIOUS/$name" || return 1; fi
  done
}

bring_back() {
  local name
  for name in node_modules dist; do
    if [ -e "$PREVIOUS/$name" ]; then as_app rm -rf "$name" && as_app mv "$PREVIOUS/$name" "$name" || return 1; fi
  done
}

# Every step is inside functions, because git replaces this file while it runs.
main() {
  [ "$(id -u)" = 0 ] || die "Run this with sudo."
  local rehearse=0 old new copy changed_database=0
  if [ "${1:-}" = "--test-rollback" ]; then rehearse=1; fi
  load_env
  cd "$APP_DIR"

  # Nothing below writes to the terminal itself: tee does, and keeps writing the log when the terminal is gone.
  # Without this, a dropped SSH connection makes commands fail half way, with the app stopped.
  trap '' HUP PIPE
  exec > >(tee -p -a "${UPDATE_LOG:-/var/log/order-desk-update.log}") 2>&1

  old="$(as_app git rev-parse HEAD)"
  as_app git fetch --quiet origin "${UPDATE_BRANCH:-main}"
  new="$(as_app git rev-parse FETCH_HEAD)"
  if [ "$old" = "$new" ] && [ "$rehearse" = 0 ]; then
    echo "Already up to date."
    return 0
  fi

  systemctl stop "$SERVICE"
  copy="${BACKUP_DIR:-/var/backups/order-desk}/before-update-$(date -u +%Y%m%d-%H%M%S).sqlite"
  if ! as_app node deploy/vps/backup-db.mjs "$GIFTCITY_DATA_DIR/giftcity.sqlite" "$copy"; then
    systemctl start "$SERVICE"
    die "The backup failed, so nothing was changed."
  fi

  # Database upgrades run when the app starts, so from the start onwards a rollback also restores the database.
  if set_aside && as_app git merge --quiet --ff-only "$new" && build && changed_database=1 && systemctl start "$SERVICE" &&
    [ "$rehearse" = 0 ] && service_healthy; then
    as_app rm -rf "$PREVIOUS"
    echo "Updated ${old:0:7} to ${new:0:7}."
    return 0
  fi

  # From here every step is tried, even if one before it, or a message to a lost terminal, fails.
  set +e
  echo "Going back to ${old:0:7}." >&2
  systemctl stop "$SERVICE"
  as_app git reset --quiet --hard "$old" || die "Could not go back to the old code. The app is stopped. The database copy is $copy"
  bring_back || die "Could not put the old build back. The app is stopped. The database copy is $copy"
  as_app rmdir "$PREVIOUS"
  if [ "$changed_database" = 1 ]; then
    stage_copy "$copy" && put_database "$INCOMING" || die "Could not restore the database. The app is stopped. The copy is $copy"
  fi
  systemctl start "$SERVICE"
  service_healthy || die "The old version did not start either. Read: sudo journalctl -u $SERVICE -n 50. The database copy is $copy"
  die "The update was undone. The old version is running."
}

main "$@"
exit
