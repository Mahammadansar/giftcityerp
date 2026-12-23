#!/usr/bin/env bash
# The daily backup. Run it as the orderdesk user; see order-desk-backup.cron.
#   sudo -u orderdesk bash /opt/order-desk/deploy/vps/backup.sh
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"
load_env
dir="${BACKUP_DIR:-/var/backups/order-desk}"
keep="${BACKUP_KEEP_DAYS:-14}"
umask 077
mkdir -p "$dir"
cd "$APP_DIR"

file="$dir/order-desk-$(date -u +%Y%m%d-%H%M%S).sqlite"
node deploy/vps/backup-db.mjs "$GIFTCITY_DATA_DIR/giftcity.sqlite" "$file"

# Old copies go only after a new one is safely made. Only the names these scripts give are touched.
find "$dir" -maxdepth 1 -type f \( -name 'order-desk-*.sqlite' -o -name 'before-update-*.sqlite' \) -mtime +"$((keep - 1))" -delete

# The optional second place. See "Backups" in README.md.
if [ -n "${BACKUP_RCLONE_TARGET:-}" ]; then
  rclone copy "$file" "$BACKUP_RCLONE_TARGET"
  rclone delete "$BACKUP_RCLONE_TARGET" --max-depth 1 --include 'order-desk-*.sqlite' --min-age "${keep}d"
  echo "Copied to $BACKUP_RCLONE_TARGET"
fi
