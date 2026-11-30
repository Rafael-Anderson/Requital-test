#!/usr/bin/env bash
# Dumps the database DATABASE_URL points at via mysqldump. Parameterized
# entirely by env vars — no hardcoded credentials anywhere in this file, and
# the password is passed via MYSQL_PWD (an env var mysqldump itself reads)
# rather than a command-line flag, so it never shows up in `ps`/shell
# history.
#
# Usage:
#   DATABASE_URL="mysql://user:pass@host:port/db" tools/backup-db.sh [output-dir]
#
# output-dir defaults to ./backups. Requires mysqldump on PATH (ships with
# any MySQL client install, and with the mysql:8.0 image CI already uses).
#
# Encryption (2026-11-30, protected customer data level 2): when
# BACKUP_AGE_RECIPIENTS_FILE names a file holding the owner's age PUBLIC key,
# the dump is streamed mysqldump | gzip | age straight into
# requital-<db>-<ts>.sql.gz.age, so the plaintext never touches the disk and
# this server can encrypt but never decrypt. Unset: the old plaintext .sql.gz.
# BACKUP_REQUIRE_ENCRYPTION=1 refuses to write a plaintext dump at all.
#
# See docs/runbook.md for the matching restore procedure and the
# migration-by-migration rollback reference.

set -euo pipefail

if [ -z "${DATABASE_URL:-}" ]; then
  echo "Error: DATABASE_URL is not set." >&2
  exit 1
fi

OUTPUT_DIR="${1:-./backups}"
mkdir -p "$OUTPUT_DIR"

# Parse mysql://user:pass@host:port/db — same connection-string shape
# common/env-validation.ts already validates at boot. CLAUDE.md's own
# convention is to percent-encode special characters in the password (e.g.
# `#` -> `%23`), so it must be decoded back here or mysqldump gets the
# literal encoded string instead of the real password.
urldecode() {
  local encoded="${1//+/ }"
  printf '%b' "${encoded//%/\\x}"
}

url="${DATABASE_URL#mysql://}"
credentials="${url%%@*}"
rest="${url#*@}"
DB_USER=$(urldecode "${credentials%%:*}")
DB_PASSWORD=$(urldecode "${credentials#*:}")
hostport="${rest%%/*}"
DB_NAME="${rest#*/}"
DB_HOST="${hostport%%:*}"
DB_PORT="${hostport#*:}"
if [ "$DB_PORT" = "$DB_HOST" ]; then
  DB_PORT=3306
fi

TIMESTAMP=$(date +%Y%m%d%H%M%S)
RECIPIENTS="${BACKUP_AGE_RECIPIENTS_FILE:-}"
if [ -n "$RECIPIENTS" ]; then
  [ -s "$RECIPIENTS" ] || { echo "Error: BACKUP_AGE_RECIPIENTS_FILE $RECIPIENTS is missing or empty." >&2; exit 1; }
  if grep -q 'AGE-SECRET-KEY' "$RECIPIENTS"; then
    echo "Error: $RECIPIENTS holds a PRIVATE key. Only the public key (age1...) belongs on the server." >&2
    exit 1
  fi
  command -v age >/dev/null || { echo "Error: age is not installed (apt-get install -y age)." >&2; exit 1; }
  OUTPUT_FILE="$OUTPUT_DIR/requital-${DB_NAME}-${TIMESTAMP}.sql.gz.age"
elif [ "${BACKUP_REQUIRE_ENCRYPTION:-0}" = 1 ]; then
  echo "Error: BACKUP_REQUIRE_ENCRYPTION=1 but no BACKUP_AGE_RECIPIENTS_FILE: refusing to write a plaintext dump." >&2
  exit 1
else
  OUTPUT_FILE="$OUTPUT_DIR/requital-${DB_NAME}-${TIMESTAMP}.sql.gz"
fi
PART="$OUTPUT_FILE.part"
trap 'rm -f "$PART"' EXIT

echo "Backing up database '$DB_NAME' from $DB_HOST:$DB_PORT to $OUTPUT_FILE ..."

# --single-transaction: consistent snapshot without locking tables (every
# table in this schema is InnoDB, the Prisma/MySQL default).
# --set-gtid-purged=OFF: avoids a GTID mismatch error restoring into a
# server with replication/GTIDs configured differently than the source.
# --no-tablespaces: the app's DB user has no PROCESS privilege, so without
# this flag mysqldump printed "Error: 'Access denied; you need (at least
# one of) the PROCESS privilege(s)' ... when trying to dump tablespaces" on
# every otherwise-successful run (exit code still 0, dump still complete).
# Verified byte-identical output with and without it against production -
# nothing in this schema uses an explicit tablespace. It matters because this
# now runs unattended: a job that prints "Error:" every night is a job
# nobody can read a real failure out of.
dump() {
  MYSQL_PWD="$DB_PASSWORD" mysqldump \
    --host="$DB_HOST" \
    --port="$DB_PORT" \
    --user="$DB_USER" \
    --single-transaction \
    --routines \
    --triggers \
    --set-gtid-purged=OFF \
    --no-tablespaces \
    "$DB_NAME"
}

# Written to <name>.part and renamed only when every stage of the pipe
# succeeded (pipefail), so a half-written dump never carries a backup name.
umask 077
if [ -n "$RECIPIENTS" ]; then
  dump | gzip | age -R "$RECIPIENTS" > "$PART"
  if [ "$(head -c 21 "$PART")" != "age-encryption.org/v1" ]; then
    echo "Error: the encrypted dump has no age header." >&2
    exit 1
  fi
else
  dump | gzip > "$PART"
fi
mv "$PART" "$OUTPUT_FILE"
trap - EXIT

echo "Backup written to $OUTPUT_FILE"
