#!/usr/bin/env bash
# ONE-OFF, OWNER-RUN. Encrypts every plaintext backup already sitting on this
# server (requital-*.sql.gz) to the owner's age PUBLIC key, and deletes each
# plaintext file only after its encrypted copy is verified.
#
# Not run by the deploy or by cron. Run it once, by hand, as the deploy user,
# after the public key file is in place (docs/runbook.md, "Encrypted backups"):
#
#   sudo -u deploy /home/deploy/requital/tools/encrypt-existing-backups.sh           # dry run: lists what it would do
#   sudo -u deploy /home/deploy/requital/tools/encrypt-existing-backups.sh --apply   # does it
#
# Verification before a plaintext file is deleted: the .age file exists, is
# non-empty, starts with the age header line, and is at least as large as the
# plaintext minus a small margin (age adds a header, it never shrinks data).
# A file that fails verification is left alone (plaintext kept, .age removed)
# and the script exits non-zero at the end.
set -euo pipefail
export LC_ALL=C

BACKUP_DIR="${BACKUP_DIR:-/home/deploy/backups}"
RECIPIENTS="${BACKUP_AGE_RECIPIENTS_FILE:-/home/deploy/.requital-backup.age-recipients}"
APPLY=0
case "${1:-}" in
  --apply) APPLY=1 ;;
  '') ;;
  *) echo "usage: $0 [--apply]" >&2; exit 2 ;;
esac

command -v age >/dev/null || { echo "age is not installed" >&2; exit 1; }
[ -s "$RECIPIENTS" ] || { echo "no recipients file at $RECIPIENTS" >&2; exit 1; }
grep -q '^age1' "$RECIPIENTS" || { echo "$RECIPIENTS has no age1... public key" >&2; exit 1; }
if grep -q 'AGE-SECRET-KEY' "$RECIPIENTS"; then
  echo "REFUSING: $RECIPIENTS contains a PRIVATE key. Only the public key (age1...) belongs on the server." >&2
  exit 1
fi

shopt -s nullglob
failed=0
done_n=0
for f in "$BACKUP_DIR"/requital-*.sql.gz; do
  out="$f.age"
  if [ -e "$out" ]; then
    echo "skip (already has $out): $f"
    continue
  fi
  if [ "$APPLY" = 0 ]; then
    echo "WOULD encrypt: $f -> $out, then delete $f"
    continue
  fi
  gzip -t "$f" || { echo "NOT a valid gzip, left alone: $f" >&2; failed=1; continue; }
  part="$out.part"
  (umask 077; age -R "$RECIPIENTS" -o "$part" "$f")
  in_size=$(wc -c < "$f")
  out_size=$(wc -c < "$part")
  head_line=$(head -c 21 "$part")
  if [ "$out_size" -gt 0 ] && [ "$head_line" = "age-encryption.org/v1" ] && [ "$out_size" -ge "$in_size" ]; then
    mv "$part" "$out"
    touch -r "$f" "$out"   # keep the dump's date for retention
    if command -v shred >/dev/null; then shred -u "$f"; else rm -f "$f"; fi
    echo "encrypted: $out ($out_size bytes); plaintext removed"
    done_n=$((done_n + 1))
  else
    rm -f "$part"
    echo "VERIFY FAILED, plaintext kept: $f" >&2
    failed=1
  fi
done
echo "done: $done_n file(s) encrypted"
exit "$failed"
