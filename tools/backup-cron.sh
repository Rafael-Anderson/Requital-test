#!/usr/bin/env bash
# The scheduled half of the backup story: dump the database, copy the dump off
# this VPS, prune both ends. tools/backup-db.sh still does the dump itself —
# this script only handles the scheduling concerns around it (where credentials
# come from, the off-host copy, retention, a readable log line per run).
#
# Installed on the VPS as /etc/cron.d/requital-backup, whose contents are
# mirrored in the repo at deploy/requital-backup.cron — same convention as
# deploy/Caddyfile. Safe to run by hand at any time; it is idempotent.
#
# Configuration (all overridable, nothing hardcoded):
#   /home/deploy/.requital-backup.env  BACKUP_S3_* credentials, mode 600
#   APP_DIR / BACKUP_DIR               where the app and the dumps live
#   {DAILY,WEEKLY,LOCAL}_KEEP_DAYS     retention, see docs/runbook.md
#   BACKUP_AGE_RECIPIENTS_FILE         the owner's age PUBLIC key; present =>
#                                      every dump is encrypted (.sql.gz.age)
#   BACKUP_REQUIRE_ENCRYPTION=1        fail instead of writing plaintext
#
# See docs/runbook.md for the restore side, the retention policy in prose, and
# the RPO/RTO this actually buys.

set -euo pipefail

APP_DIR="${APP_DIR:-/home/deploy/requital}"
BACKUP_DIR="${BACKUP_DIR:-/home/deploy/backups}"
ENV_FILE="${BACKUP_ENV_FILE:-/home/deploy/.requital-backup.env}"
DAILY_KEEP_DAYS="${DAILY_KEEP_DAYS:-14}"
WEEKLY_KEEP_DAYS="${WEEKLY_KEEP_DAYS:-56}"
LOCAL_KEEP_DAYS="${LOCAL_KEEP_DAYS:-7}"
DEFAULT_RECIPIENTS=/home/deploy/.requital-backup.age-recipients

# Everything below works in absolute paths, and `find` refuses to run at all if
# it cannot get back to the directory it started in — so don't inherit one.
cd /

log() { echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ') $*"; }

# A backup that fails silently is the failure mode this whole job exists to
# prevent, and cron mail is not configured on this box. So a failure also goes
# to the app's OWN error-tracking webhook (ERROR_TRACKING_WEBHOOK_URL in
# backend/.env) — one URL to configure for both the API's 5xx alerts and this.
# Unset ⇒ no alert, exactly as before. Mirrors the flavour detection in
# backend/src/common/error-tracking/webhook-payload.ts; keep the two in step.
alert() {
  local url text body
  url=$(grep -m1 '^ERROR_TRACKING_WEBHOOK_URL=' "$APP_DIR/backend/.env" 2>/dev/null | cut -d= -f2-) || return 0
  [ -n "$url" ] || return 0
  # Strip what would break the hand-built JSON below. Every caller passes a
  # literal, so this is a belt, not the mechanism.
  text="Requital DB backup FAILED on $(hostname): $(printf '%s' "$*" | tr -d '"\\' | tr '\n' ' ')"
  case "$url" in
    *hooks.slack.com*) body="{\"text\": \"$text\"}" ;;
    *discord.com*| *discordapp.com*) body="{\"content\": \"$text\"}" ;;
    *) body="{\"message\": \"$text\", \"source\": \"backup-cron\"}" ;;
  esac
  curl -sS --max-time 10 -o /dev/null -X POST -H 'Content-Type: application/json' \
    -d "$body" "$url" || log "WARNING: could not deliver the failure alert to the webhook"
}

die() {
  log "FAILED: $*"
  alert "$*"
  exit 1
}

# BACKUP_S3_* mirrors the shape of the app's own storage-provider vars
# (S3_ENDPOINT/S3_BUCKET/S3_REGION/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY — see
# backend/src/storage/storage-provider.factory.ts) but under deliberately
# separate names, because this is a separate bucket with its own key: the app
# must not be able to delete the backups, and a leak on either side must not
# reach the other.
if [ -f "$ENV_FILE" ]; then
  set -a
  . "$ENV_FILE"
  set +a
fi

# The DB password is read out of the app's own env file rather than copied into
# a second one — one source of truth, nothing to drift when it is rotated.
DATABASE_URL=$(grep -m1 '^DATABASE_URL=' "$APP_DIR/backend/.env" | cut -d= -f2- || true)
[ -n "$DATABASE_URL" ] || die "no DATABASE_URL in $APP_DIR/backend/.env"

# Encrypt when the owner's public key is in place (the file can also be named
# in the env file). The server holds only the PUBLIC key, so it can write a
# backup it cannot read back.
if [ -z "${BACKUP_AGE_RECIPIENTS_FILE:-}" ] && [ -s "$DEFAULT_RECIPIENTS" ]; then
  BACKUP_AGE_RECIPIENTS_FILE="$DEFAULT_RECIPIENTS"
fi
export BACKUP_AGE_RECIPIENTS_FILE="${BACKUP_AGE_RECIPIENTS_FILE:-}"
export BACKUP_REQUIRE_ENCRYPTION="${BACKUP_REQUIRE_ENCRYPTION:-0}"
[ -n "$BACKUP_AGE_RECIPIENTS_FILE" ] || log "WARNING: no age public key ($DEFAULT_RECIPIENTS): this dump is NOT encrypted."

backup_out=$(DATABASE_URL="$DATABASE_URL" "$APP_DIR/tools/backup-db.sh" "$BACKUP_DIR") ||
  die "mysqldump failed"

# backup-db.sh names the file itself (timestamped) and prints it.
DUMP=$(printf '%s\n' "$backup_out" | sed -n 's/^Backup written to //p' | tail -1)
if [ -z "$DUMP" ] || [ ! -s "$DUMP" ]; then die "backup-db.sh reported no file"; fi
case "$DUMP" in
  # An encrypted dump cannot be gzip-tested here (no private key on this box,
  # by design); backup-db.sh already refused a stream without the age header.
  *.age) [ "$(head -c 21 "$DUMP")" = "age-encryption.org/v1" ] || die "$DUMP has no age header" ;;
  *) gzip -t "$DUMP" || die "$DUMP is not a valid gzip archive" ;;
esac

if [ -z "${BACKUP_S3_BUCKET:-}" ]; then
  log "WARNING: no BACKUP_S3_BUCKET in $ENV_FILE — $(basename "$DUMP") exists on this VPS ONLY."
  log "WARNING: skipping the off-host copy, and skipping the local prune with it"
  log "WARNING: (a dump is never deleted from the one place it exists)."
  exit 0
fi

# Nothing leaves this server that someone else could read.
case "$DUMP" in *.age) ;; *) die "not copied: this dump is not encrypted (docs/runbook.md, Encrypted backups)" ;; esac

command -v rclone >/dev/null || die "rclone is not installed (apt-get install -y rclone)"
for var in BACKUP_S3_ENDPOINT BACKUP_S3_ACCESS_KEY_ID BACKUP_S3_SECRET_ACCESS_KEY; do
  [ -n "${!var:-}" ] || die "$var is not set in $ENV_FILE"
done

# rclone takes its whole remote definition from the environment, so there is no
# config file holding credentials and nothing secret in the argv that `ps`
# would show. The var-name suffix after RCLONE_CONFIG_ is the remote name, so
# these are the remote `offsite:` referenced below.
# No config file at all — every setting is in the environment. Without this
# rclone logs a "Config file not found - using defaults" NOTICE to stderr on
# every invocation, which is three lines of noise per night in the log.
export RCLONE_CONFIG=/dev/null
export RCLONE_CONFIG_OFFSITE_TYPE="${BACKUP_S3_TYPE:-s3}"
export RCLONE_CONFIG_OFFSITE_PROVIDER="${BACKUP_S3_PROVIDER:-Other}"
export RCLONE_CONFIG_OFFSITE_ENDPOINT="$BACKUP_S3_ENDPOINT"
export RCLONE_CONFIG_OFFSITE_REGION="${BACKUP_S3_REGION:-auto}"
export RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID"
export RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_ACCESS_KEY"
# The backup key only needs Put/List/Delete on one bucket, not CreateBucket,
# which rclone would otherwise probe for on every run.
export RCLONE_CONFIG_OFFSITE_NO_CHECK_BUCKET=true

# Copy the whole directory rather than just tonight's file: a run whose upload
# failed is caught up by the next one, and the dumps already sitting on this
# box get backfilled by the first successful run. Costs nothing — rclone skips
# what is already there.
rclone copy "$BACKUP_DIR" "offsite:$BACKUP_S3_BUCKET/daily" --include '*.sql.gz.age' ||
  die "off-host copy to $BACKUP_S3_BUCKET/daily failed"

# Sunday's dump doubles as that week's weekly copy. Splitting the two
# retentions by prefix means retention is two --min-age deletes below instead
# of any date arithmetic in here.
if [ "$(date -u +%u)" = 7 ]; then
  rclone copyto "$DUMP" "offsite:$BACKUP_S3_BUCKET/weekly/$(basename "$DUMP")" ||
    die "weekly copy to $BACKUP_S3_BUCKET/weekly failed"
fi

rclone delete --min-age "${DAILY_KEEP_DAYS}d" "offsite:$BACKUP_S3_BUCKET/daily" ||
  die "pruning $BACKUP_S3_BUCKET/daily failed"
rclone delete --min-age "${WEEKLY_KEEP_DAYS}d" "offsite:$BACKUP_S3_BUCKET/weekly" ||
  die "pruning $BACKUP_S3_BUCKET/weekly failed"

# Local copies are pruned only here, after the off-host copy has succeeded, so
# a dump is never deleted from the only place it exists. That is also why an old
# unencrypted dump stays: it was not copied.
find "$BACKUP_DIR" -name '*.sql.gz.age' -type f -mtime "+$LOCAL_KEEP_DAYS" -delete

log "OK: $(basename "$DUMP") ($(du -h "$DUMP" | cut -f1)) -> $BACKUP_S3_BUCKET/daily"
