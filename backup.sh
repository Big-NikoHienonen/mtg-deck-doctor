#!/usr/bin/env bash
set -euo pipefail
# Copies a backup of the live app's data to this computer. The Machine writes the backup
# (`mtg-deck-doctor backup`), this script pulls it over SFTP, checks that it reads, and deletes the copy on
# the Machine. The backup holds password hashes and the key that signs sign-in cookies, so the folder and
# the file are readable by you only.
#
#   ./backup.sh                  into ~/Backups/mtg-deck-doctor
#   ./backup.sh ~/some/folder    into that folder
#   APP=other-app ./backup.sh    for an app with another name
# You need to be signed in to Fly (`fly auth login`).
APP="${APP:-mtg-deck-doctor}"
DEST="${1:-$HOME/Backups/mtg-deck-doctor}"
NAME="mtg-deck-doctor-backup-$(date +%Y-%m-%d-%H%M%S).tar.gz"
REMOTE="/tmp/$NAME"

command -v fly >/dev/null || { echo "flyctl isn't installed. See https://fly.io/docs/flyctl/install/" >&2; exit 1; }

umask 077
mkdir -p "$DEST"
chmod go-rwx "$DEST"

# The server runs as `app`, and so does the command, so the backup is owned by the user that owns the data.
# Whatever happens next, don't leave a copy of the backup on the Machine.
cleanup() {
  if ! fly ssh console -a "$APP" -u app -C "rm -f $REMOTE" >/dev/null 2>&1; then
    echo "Couldn't reach the Machine to delete $REMOTE. If the backup was made, it is still there: fly ssh console -a $APP -u app -C \"rm $REMOTE\"" >&2
  fi
}
trap cleanup EXIT

fly ssh console -a "$APP" -u app -C "/app/.venv/bin/mtg-deck-doctor backup $REMOTE"
fly ssh sftp get -a "$APP" "$REMOTE" "$DEST/$NAME"

# A backup that doesn't read is worse than none: say so now, not on the day it is needed.
if ! files="$(tar -tzf "$DEST/$NAME" | wc -l)" || [ "$files" -eq 0 ]; then
  rm -f "$DEST/$NAME"
  echo "The file that came back wasn't a readable backup, so it was deleted. Try again." >&2
  exit 1
fi
chmod 600 "$DEST/$NAME"
echo "Saved $DEST/$NAME ($(du -h "$DEST/$NAME" | cut -f1 | tr -d ' '), $((files)) files)."
