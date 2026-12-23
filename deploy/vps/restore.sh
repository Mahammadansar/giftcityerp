#!/usr/bin/env bash
# Makes a backup the live database again. Everything entered after that backup is lost.
#   sudo bash /opt/order-desk/deploy/vps/restore.sh /var/backups/order-desk/order-desk-<date>.sqlite
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"
[ "$(id -u)" = 0 ] || die "Run this with sudo."
[ -f "${1:-}" ] || die "Usage: sudo bash restore.sh <backup file>"
backup="$(readlink -f "$1")"
load_env
cd "$APP_DIR"

stage_copy "$backup"
systemctl stop "$SERVICE"
put_database "$INCOMING"
systemctl start "$SERVICE"
service_healthy || die "The app did not start. Read: sudo journalctl -u $SERVICE -n 50"
echo "Restored $backup. Delete the kept folder once you are sure."
