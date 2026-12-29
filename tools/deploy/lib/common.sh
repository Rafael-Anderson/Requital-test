#!/usr/bin/env bash
# Shared helpers for deploy.sh and rollback.sh (sourced, never executed). Keeps
# the lock, the redacted log, the build steps, the pm2 restart and the health
# checks in ONE place so a deploy and a rollback cannot drift apart.
#
# Everything is parameterised by environment variables (defaults are the
# production VPS layout from docs/runbook.md "Manual deploy on the VPS"); the tests point them at
# temp directories and put fake binaries (npm, pm2, mysql, curl, ...) first on
# PATH. Credentials are never put in argv: the DB password travels only in the
# MYSQL_PWD environment of a single command.
#
# See docs/runbook.md ("Deploy via GitHub Actions").

APP_DIR="${APP_DIR:-/home/deploy/requital}"
LOG_DIR="${LOG_DIR:-/home/deploy/deploy-logs}"
LOCK_FILE="${LOCK_FILE:-/home/deploy/.requital-deploy.lock}"
BACKUP_DIR="${BACKUP_DIR:-/home/deploy/backups}"
# shellcheck disable=SC2034 # read by deploy.sh (step 6 backup encryption)
AGE_RECIPIENTS="${BACKUP_AGE_RECIPIENTS_FILE:-/home/deploy/.requital-backup.age-recipients}"
PM2_BACKEND="${PM2_BACKEND:-requital-backend}"
PM2_ADMIN="${PM2_ADMIN:-requital-admin}"
PM2_STOREFRONT="${PM2_STOREFRONT:-requital-storefront}"
PORT_BACKEND="${PORT_BACKEND:-3000}"
PORT_ADMIN="${PORT_ADMIN:-3001}"
PORT_STOREFRONT="${PORT_STOREFRONT:-3002}"
DEPLOY_USER_EXPECTED="${DEPLOY_USER_EXPECTED:-deploy}"
MIN_FREE_KB="${MIN_FREE_KB:-2097152}"
MIN_FREE_WORK_KB="${MIN_FREE_WORK_KB:-102400}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-60}"
POLL_INTERVAL="${POLL_INTERVAL:-2}"
STABLE_WAIT="${STABLE_WAIT:-15}"

CURRENT_STEP="0"

# Printed in the failure trap; set by the caller once it knows the old SHA.
ROLLBACK_HINT=""

step() {
  CURRENT_STEP="$1"
  echo
  echo "=== step $1: $2 ==="
}

note() { echo "$*"; }

# Gate refusal: nothing has been changed yet. Exit 2 (distinct from a failure).
refuse() {
  echo "REFUSED: $*" >&2
  exit 2
}

fail() {
  echo "Error: $*" >&2
  exit 1
}

# Every external program that could leave a long-lived child (a pm2 daemon, a
# build tool's background worker, ...) runs with the lock descriptor (fd 9)
# closed, so a lingering child can never keep the deploy lock held after this
# script has exited. Plain shell functions shadowing the commands keeps every
# call site unchanged (and greppable by the test fakes, which sit on PATH).
pm2() { command pm2 "$@" 9>&-; }
git() { command git "$@" 9>&-; }
node() { command node "$@" 9>&-; }
npm() { command npm "$@" 9>&-; }
npx() { command npx "$@" 9>&-; }
mysql() { command mysql "$@" 9>&-; }
curl() { command curl "$@" 9>&-; }

# One private scratch directory per run (TMPDIR-relative), removed on EVERY exit
# path by on_exit_common. All temporary files live in it.
WORK_DIR=""
make_workdir() {
  WORK_DIR="$(mktemp -d)"
}

# ---- lock + log -------------------------------------------------------------

acquire_lock() {
  mkdir -p "$(dirname "$LOCK_FILE")"
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    echo "Error: another deploy is running (lock $LOCK_FILE is held)." >&2
    exit 3
  fi
}

# setup_logging <prefix> <sha>: from here on stdout and stderr go through the
# redaction filter into a 0600 log file AND to the caller (the SSH session).
setup_logging() {
  mkdir -p "$LOG_DIR"
  chmod 700 "$LOG_DIR" 2>/dev/null || true
  LOG_FILE="$LOG_DIR/$1-$(date -u +%Y%m%dT%H%M%SZ)-${2:0:7}.log"
  ( umask 077; : > "$LOG_FILE" )
  # The logging subshell closes fd 9 first: it outlives this script by a moment
  # and must never hold the deploy lock.
  exec > >(exec 9>&-; redact | tee -a "$LOG_FILE") 2>&1
  echo "log: $LOG_FILE"
}

on_exit_common() {
  local rc=$?
  trap - EXIT
  # Optional caller cleanup (deploy.sh removes its temporary matrix script).
  if [ -n "${EXIT_HOOK:-}" ]; then "$EXIT_HOOK" || true; fi
  if [ -n "${DEPLOY_TMP_DIR:-}" ] && [ -d "$DEPLOY_TMP_DIR" ]; then
    rm -rf "$DEPLOY_TMP_DIR"
  fi
  if [ -n "$WORK_DIR" ] && [ -d "$WORK_DIR" ]; then
    rm -rf "$WORK_DIR"
  fi
  if [ "$rc" -ne 0 ] && [ "${RESULT_LINE:-yes}" = "yes" ]; then
    if [ "$rc" -eq 2 ]; then
      echo "DEPLOY_RESULT=REFUSED"
    elif [ "$rc" -eq 3 ]; then
      echo "DEPLOY_RESULT=BUSY"
    else
      echo "DEPLOY_RESULT=FAILED step=$CURRENT_STEP"
    fi
    [ -z "$ROLLBACK_HINT" ] || echo "$ROLLBACK_HINT"
  fi
  exit "$rc"
}

# ---- environment / preflight --------------------------------------------------

require_cmds() {
  local c missing=""
  for c in "$@"; do
    # type -P: real executables only (command -v would also find our pm2() wrapper).
    type -P "$c" >/dev/null 2>&1 || missing="$missing $c"
  done
  [ -z "$missing" ] || fail "required command(s) missing:$missing"
}

check_user() {
  local who
  who="$(id -un)"
  [ "$who" = "$DEPLOY_USER_EXPECTED" ] || refuse "must run as '$DEPLOY_USER_EXPECTED' (running as '$who')."
}

check_disk() {
  local free work_free
  free="$(df -Pk "$APP_DIR" | awk 'NR==2 {print $4}')"
  case "$free" in ''|*[!0-9]*) fail "cannot read free disk space for $APP_DIR." ;; esac
  [ "$free" -ge "$MIN_FREE_KB" ] || refuse "free disk ${free} KB is below the ${MIN_FREE_KB} KB minimum."
  note "disk: ${free} KB free"
  # The scratch directory (changed-file list, per-row hashes) lives under TMPDIR,
  # which may be a different, smaller file system than the app directory.
  work_free="$(df -Pk "$WORK_DIR" | awk 'NR==2 {print $4}')"
  case "$work_free" in ''|*[!0-9]*) fail "cannot read free disk space for $WORK_DIR." ;; esac
  [ "$work_free" -ge "$MIN_FREE_WORK_KB" ] || refuse "free space for the scratch directory $WORK_DIR is ${work_free} KB, below the ${MIN_FREE_WORK_KB} KB minimum (set TMPDIR to a larger file system)."
  note "scratch disk: ${work_free} KB free"
}

# pm2_table: "name status uptimeSeconds restarts" per process, reduced from
# `pm2 jlist` so no env, args or paths ever reach the log.
pm2_table() {
  pm2 jlist | node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const i = s.indexOf("[");
      const list = JSON.parse(i >= 0 ? s.slice(i) : "[]");
      for (const p of list) {
        const e = p.pm2_env || {};
        const up = e.pm_uptime ? Math.max(0, Math.floor((Date.now() - e.pm_uptime) / 1000)) : 0;
        console.log([p.name, e.status, up, e.restart_time || 0].join(" "));
      }
    });'
}

pm2_status_of() { pm2_table | awk -v n="$1" '$1==n {print $2}'; }
pm2_restarts_of() { pm2_table | awk -v n="$1" '$1==n {print $4}'; }

check_pm2_online() {
  local table n line state
  table="$(pm2_table)" || fail "pm2 jlist failed."
  for n in "$PM2_BACKEND" "$PM2_STOREFRONT" "$PM2_ADMIN"; do
    line="$(awk -v n="$n" '$1==n {print "pm2: " $1 " " $2 " uptime=" $3 "s restarts=" $4}' <<< "$table")"
    [ -n "$line" ] || fail "pm2 process '$n' not found."
    echo "$line"
    state="$(awk -v n="$n" '$1==n {print $2}' <<< "$table")"
    [ "$state" = "online" ] || refuse "pm2 process '$n' is not online; fix that before deploying."
  done
}

# check_pm2_present: for rollback.sh. A rollback exists to repair a broken state, so a
# process that is errored or stopped is a warning, not a reason to refuse; only a
# process that does not exist at all (wrong PM2_* names, wrong user) stops it.
check_pm2_present() {
  local table n line state
  table="$(pm2_table)" || fail "pm2 jlist failed."
  for n in "$PM2_BACKEND" "$PM2_STOREFRONT" "$PM2_ADMIN"; do
    line="$(awk -v n="$n" '$1==n {print "pm2: " $1 " " $2 " uptime=" $3 "s restarts=" $4}' <<< "$table")"
    [ -n "$line" ] || fail "pm2 process '$n' not found."
    echo "$line"
    state="$(awk -v n="$n" '$1==n {print $2}' <<< "$table")"
    [ "$state" = "online" ] || echo "WARNING: pm2 process '$n' is '$state'; the rollback will restart it."
  done
}

# ---- database -------------------------------------------------------------------

# Percent-decoding only. A '+' stays a '+' (this is a password, not a form
# field), and existing backslashes are escaped first so printf %b cannot
# interpret them.
urldecode() {
  local encoded="${1//\\/\\\\}"
  printf '%b' "${encoded//%/\\x}"
}

# Reads ONLY the DATABASE_URL line of backend/.env straight into variables; the
# file is never echoed and the value never printed. Parsing is deliberately
# robust: the query string is dropped first (it may contain '/'), the userinfo
# is everything up to the LAST '@', the database name is the first path segment.
# A raw '@' in the user or password is refused (percent-encode it, per CLAUDE.md),
# because the backup scripts split at the first one.
load_db_config() {
  local envfile="$APP_DIR/backend/.env" line url userinfo rest hostport
  [ -f "$envfile" ] || fail "$envfile not found."
  line="$(grep -m1 '^DATABASE_URL=' "$envfile" || true)"
  [ -n "$line" ] || fail "DATABASE_URL not set in $envfile."
  url="${line#DATABASE_URL=}"
  url="${url%\"}"; url="${url#\"}"; url="${url%\'}"; url="${url#\'}"
  url="${url#mysql://}"
  url="${url%%\?*}"
  case "$url" in *@*) ;; *) fail "DATABASE_URL has no credentials (user:password@host)." ;; esac
  userinfo="${url%@*}"
  rest="${url##*@}"
  # tools/backup-db.sh and restore-db.sh split at the FIRST '@'. A raw '@' in the
  # password would pass this preflight and then fail the backup at step 6, so
  # refuse it here with the fix.
  case "$userinfo" in *@*) fail "DATABASE_URL contains a raw '@' inside the user or password. Percent-encode special characters (@ becomes %40, as CLAUDE.md requires) in backend/.env." ;; esac
  case "$rest" in */*) ;; *) fail "DATABASE_URL has no database name." ;; esac
  hostport="${rest%%/*}"
  DB_NAME="${rest#*/}"
  DB_NAME="${DB_NAME%%/*}"
  DB_USER="$(urldecode "${userinfo%%:*}")"
  DB_PASSWORD="$(urldecode "${userinfo#*:}")"
  DB_HOST="${hostport%%:*}"
  DB_PORT="${hostport#*:}"
  [ "$DB_PORT" != "$DB_HOST" ] || DB_PORT=3306
  if [ -z "$DB_USER" ] || [ -z "$DB_HOST" ] || [ -z "$DB_NAME" ]; then fail "DATABASE_URL could not be parsed."; fi
  # Normalised (query-free) URL for the child scripts that parse a URL themselves.
  # shellcheck disable=SC2034  # read by deploy.sh
  DB_URL_BASE="mysql://${userinfo}@${hostport}"
  # shellcheck disable=SC2034  # read by deploy.sh
  DATABASE_URL_VALUE="${DB_URL_BASE}/${DB_NAME}"
}

# db_query_in <database> <sql>: read-only helper (callers only pass SELECT or the
# scratch-database DDL). Password via MYSQL_PWD, never argv.
db_query_in() {
  MYSQL_PWD="$DB_PASSWORD" mysql --host="$DB_HOST" --port="$DB_PORT" --user="$DB_USER" \
    --batch --skip-column-names "$1" -e "$2"
}
db_query() { db_query_in "$DB_NAME" "$1"; }

# ---- git ----------------------------------------------------------------------------

check_clean_tree() {
  local dirty
  dirty="$(git -C "$APP_DIR" status --porcelain)"
  if [ -n "$dirty" ]; then
    printf '%s\n' "$dirty" | sed -n '1,20p' >&2
    refuse "working tree at $APP_DIR is not clean (uncommitted or untracked files, see above). Hotfixes and merchant uploads have been found here before: resolve them by hand."
  fi
  note "working tree: clean"
}

# ---- builds -----------------------------------------------------------------------------

build_backend() {
  ( cd "$APP_DIR/backend" && npm ci )
}

assert_backend_dist() {
  if [ ! -f "$APP_DIR/backend/dist/main.js" ]; then
    echo "backend/dist/main.js missing after build; wiping dist and rebuilding once (docs/runbook.md, "A build that succeeds but emits nothing")."
    rm -rf "$APP_DIR/backend/dist"
    ( cd "$APP_DIR/backend" && npm run build )
  fi
  [ -f "$APP_DIR/backend/dist/main.js" ] || fail "backend/dist/main.js still missing after rebuild."
  note "backend dist/main.js: present"
}

assert_storefront_rewrite() {
  # assert_storefront_rewrite <built .next dir>
  local manifest="$1/routes-manifest.json" want="http://127.0.0.1:$PORT_BACKEND/:path*"
  [ -f "$manifest" ] || fail "$manifest missing after storefront build."
  WANT="$want" node -e '
    const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const hit = (v) => typeof v === "string" ? v === process.env.WANT
      : v && typeof v === "object" ? Object.values(v).some(hit) : false;
    process.exit(hit(m.rewrites) ? 0 : 1);' "$manifest" \
    || fail "storefront routes-manifest does not rewrite /api to $want (INTERNAL_API_URL not baked in)."
  note "storefront routes-manifest rewrite: $want"
}

# ---- Next app builds: always from a clean output ----------------------------------------------
# Deploy run 45 built admin IN PLACE and Next 16.3's Turbopack persistent build
# cache (.next/cache, on by default) handed back the previous commit's CSS. So:
#   - build into a FRESH directory (.next-deploy-build, removed first; the apps'
#     next.config reads NEXT_DIST_DIR) with the build cache disabled in next.config;
#   - swap it in (two renames, .next -> .next-deploy-prev, staging -> .next) right
#     before that app's pm2 restart, so the live app never reads a half-built .next;
#   - after the restart, verify_live_build checks the live HTML against the new output.
# A commit whose next.config predates NEXT_DIST_DIR (a rollback target) is built in
# place after deleting .next/cache, so it is still a clean build.
NEXT_STAGE=".next-deploy-build"
NEXT_PREV=".next-deploy-prev"
declare -gA BUILT_ID=() BUILD_MODE=()

ensure_deploy_excludes() {
  # The staging dirs must never make the working tree look dirty (step 2), even
  # after a rollback to a commit whose .gitignore does not list them.
  local ex="$APP_DIR/.git/info/exclude"
  mkdir -p "$(dirname "$ex")"
  grep -qxF '.next-deploy-*' "$ex" 2>/dev/null || echo '.next-deploy-*' >> "$ex"
}

# A staged build type-checks with the app's tsconfig.json, which also lists
# .next/types: during a deploy that is the LIVE previous build, whose generated
# validator.ts imports every page of the previous commit, so a page moved or
# deleted between the two commits failed the build (deploy run 46412912384,
# TS2307). A commit that carries tsconfig.deploy.json selects it in next.config
# (types of the output being built only). For an older commit (a rollback
# target), the build runs with those two include entries removed from
# tsconfig.json and the committed file is restored right after, pass or fail.
# The live .next is never touched.
STALE_TYPE_GLOBS='".next/types/**/*.ts" ".next/dev/types/**/*.ts"'
build_without_stale_types() {
  local app="$1"; shift
  local dir="$APP_DIR/$app" rc=0
  if [ ! -f "$dir/tsconfig.json" ]; then
    ( cd "$dir" && npm ci && env "$@" NEXT_DIST_DIR="$NEXT_STAGE" npm run build ) || fail "$app build failed."
    return 0
  fi
  node -e '
    const fs = require("fs");
    const f = process.argv[1];
    const drop = new Set([".next/types/**/*.ts", ".next/dev/types/**/*.ts"]);
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    if (!Array.isArray(j.include)) process.exit(0);
    j.include = j.include.filter((p) => !drop.has(p));
    fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n");
  ' "$dir/tsconfig.json" || fail "$app: could not prepare tsconfig.json for a build without stale types."
  note "$app: no tsconfig.deploy.json at this commit; building with $STALE_TYPE_GLOBS left out of tsconfig.json (restored after the build)"
  ( cd "$dir" && npm ci && env "$@" NEXT_DIST_DIR="$NEXT_STAGE" npm run build ) || rc=$?
  git -C "$APP_DIR" checkout -q -- "$app/tsconfig.json" || fail "$app: could not restore tsconfig.json after the build."
  [ "$rc" = 0 ] || fail "$app build failed (exit $rc)."
}

build_next_app() {
  # build_next_app <admin|storefront> [VAR=value ...]
  local app="$1"; shift
  local dir="$APP_DIR/$app" out
  ensure_deploy_excludes
  rm -rf "${dir:?}/$NEXT_STAGE"
  if grep -q 'NEXT_DIST_DIR' "$dir/next.config.ts" 2>/dev/null; then
    if [ -f "$dir/tsconfig.deploy.json" ]; then
      ( cd "$dir" && npm ci && env "$@" NEXT_DIST_DIR="$NEXT_STAGE" npm run build )
    else
      build_without_stale_types "$app" "$@"
    fi
    out="$dir/$NEXT_STAGE"
    BUILD_MODE[$app]=staged
  else
    rm -rf "${dir:?}/.next/cache"
    ( cd "$dir" && npm ci && env "$@" npm run build )
    out="$dir/.next"
    BUILD_MODE[$app]=inplace
  fi
  [ -s "$out/BUILD_ID" ] || fail "$app build produced no BUILD_ID in $out."
  # A build must not edit tracked files (Next rewrites tsconfig.json when its
  # include list lacks the dist dir's types; the committed tsconfig carries
  # them). A dirty tree would refuse every later deploy at step 2.
  local dirty
  dirty="$(git -C "$APP_DIR" status --porcelain --untracked-files=no -- "$app")"
  [ -z "$dirty" ] || fail "$app build changed tracked files (the next deploy would refuse a dirty tree):
$dirty"
  BUILT_ID[$app]="$(cat "$out/BUILD_ID")"
  note "$app: clean build, BUILD_ID ${BUILT_ID[$app]} (${BUILD_MODE[$app]}: $(basename "$out"))"
}

swap_next_app() {
  # swap_next_app <admin|storefront>: put the fresh build live (only after a staged build).
  local app="$1" dir="$APP_DIR/$1"
  [ "${BUILD_MODE[$app]:-}" = staged ] || return 0
  [ -d "$dir/$NEXT_STAGE" ] || fail "$app: staged build $NEXT_STAGE is missing at swap time."
  rm -rf "${dir:?}/$NEXT_PREV"
  if [ -e "$dir/.next" ]; then mv "$dir/.next" "$dir/$NEXT_PREV"; fi
  mv "$dir/$NEXT_STAGE" "$dir/.next"
  [ "$(cat "$dir/.next/BUILD_ID" 2>/dev/null)" = "${BUILT_ID[$app]}" ] || fail "$app: .next/BUILD_ID after the swap is not the one just built."
  note "$app: swapped the new build into .next (previous kept as $NEXT_PREV)"
}

verify_live_build() {
  # verify_live_build <admin|storefront> <url> [curl args...]
  local app="$1" url="$2"; shift 2
  local html
  html="$(curl -s --max-time 15 "$@" "$url" 2>/dev/null || true)"
  if ! printf '%s' "$html" | node "$SELF_DIR/lib/live-build.js" "$app" "$APP_DIR/$app/.next" "${BUILT_ID[$app]:-}"; then
    fail "build verification: the live $app does not serve the build this deploy produced (evidence above)."
  fi
}

build_storefront() {
  build_next_app storefront INTERNAL_API_URL="http://127.0.0.1:$PORT_BACKEND"
  if [ "${BUILD_MODE[storefront]}" = staged ]; then
    assert_storefront_rewrite "$APP_DIR/storefront/$NEXT_STAGE"
  else
    assert_storefront_rewrite "$APP_DIR/storefront/.next"
  fi
}

build_admin() {
  build_next_app admin
}

# ---- restart + health -------------------------------------------------------------------------

http_code() {
  # http_code <url> [curl args...]; prints 000 on transport failure.
  local url="$1"; shift
  curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@" "$url" 2>/dev/null || true
}

wait_online() {
  local name="$1" waited=0 st
  while :; do
    st="$(pm2_status_of "$name")"
    [ "$st" = "online" ] && break
    waited=$((waited + POLL_INTERVAL))
    [ "$waited" -le "$HEALTH_TIMEOUT" ] || fail "$name did not come online within ${HEALTH_TIMEOUT}s (status '${st:-unknown}')."
    sleep "$POLL_INTERVAL"
  done
  # Stable: the restart counter must not climb while we wait (crash loop).
  local r1 r2
  r1="$(pm2_restarts_of "$name")"
  sleep "$STABLE_WAIT"
  r2="$(pm2_restarts_of "$name")"
  [ "$r1" = "$r2" ] || fail "$name is crash-looping (restart count $r1 -> $r2)."
  note "$name: online, restart count stable at $r2"
}

wait_http() {
  # wait_http <label> <url> <ok-predicate: ready200|ok200to399> [curl args...]
  local label="$1" url="$2" mode="$3"; shift 3
  local waited=0 code
  while :; do
    code="$(http_code "$url" "$@")"
    case "$mode" in
      ready200) [ "$code" = "200" ] && break ;;
      ok200to399) case "$code" in 2[0-9][0-9]|3[0-9][0-9]) break ;; esac ;;
    esac
    waited=$((waited + POLL_INTERVAL))
    [ "$waited" -le "$HEALTH_TIMEOUT" ] || fail "$label health check failed (last HTTP $code) after ${HEALTH_TIMEOUT}s."
    sleep "$POLL_INTERVAL"
  done
  note "$label: HTTP $code"
}

restart_one() {
  local name="$1"
  case "$name" in
    "$PM2_STOREFRONT") swap_next_app storefront ;;
    "$PM2_ADMIN") swap_next_app admin ;;
  esac
  note "pm2 restart $name"
  pm2 restart "$name"
  wait_online "$name"
  case "$name" in
    "$PM2_BACKEND") wait_http backend "http://127.0.0.1:$PORT_BACKEND/health/ready" ready200 ;;
    "$PM2_STOREFRONT")
      wait_http storefront "http://127.0.0.1:$PORT_STOREFRONT/" ok200to399 -H "Host: ${SMOKE_SLUG}.requital.io"
      verify_live_build storefront "http://127.0.0.1:$PORT_STOREFRONT/" -H "Host: ${SMOKE_SLUG}.requital.io" ;;
    "$PM2_ADMIN")
      wait_http admin "http://127.0.0.1:$PORT_ADMIN/" ok200to399
      verify_live_build admin "http://127.0.0.1:$PORT_ADMIN/login" ;;
  esac
}

# udora_report <phase>: READ-ONLY counts of what the Udora integration has done
# (per Requital shop id): flag overrides, connections, imported orders by
# Requital status / Udora status / link state, alert jobs by kind and status,
# write-backs and inbox rows. Shop ids, statuses and counts only: never a name,
# phone, address, token or order content. Informational; a failed query never
# fails the run.
udora_report() {
  local phase="$1"
  if [ "$(db_query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'udorastore'" 2>/dev/null)" != "1" ]; then
    echo "udora report ($phase): no Udora tables"
    return 0
  fi
  echo "udora report ($phase) (read-only; shop ids and counts only):"
  _udora_q() {
    local label="$1" sql="$2" out
    echo "  $label"
    if out="$(db_query "$sql" 2>/dev/null)"; then
      if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
    else
      echo "    (query failed)"
    fi
  }
  _udora_q "flag overrides [shopId enabled]:" \
    "SELECT shopId, enabled FROM shopfeatureoverride WHERE featureKey = 'udora_integration' ORDER BY shopId"
  _udora_q "legacy connection rows [shopId status writeBackEnabled connectedAt]:" \
    "SELECT shopId, status, writeBackEnabled, IFNULL(DATE_FORMAT(connectedAt, '%Y-%m-%d %H:%i'), '-') FROM udorastore ORDER BY shopId"
  if [ "$(db_query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'udoraconnection'" 2>/dev/null)" = "1" ]; then
    _udora_q "connections [shopId status credentialStatus count]:" \
      "SELECT shopId, status, IFNULL(credentialStatus, '-'), COUNT(*) FROM udoraconnection GROUP BY shopId, status, credentialStatus ORDER BY shopId"
    _udora_q "linked Udora shops [shopId status writeBackEnabled count]:" \
      "SELECT shopId, status, writeBackEnabled, COUNT(*) FROM udorashoplink GROUP BY shopId, status, writeBackEnabled ORDER BY shopId"
    _udora_q "connections, detail [connectionId shopId credentialStatus throttledUntil holdingShopCount lastWebhookAt lastError]:" \
      "SELECT id, shopId, IFNULL(credentialStatus, '-'), IFNULL(DATE_FORMAT(throttledUntil, '%Y-%m-%d %H:%i'), '-'), IFNULL(holdingShopCount, '-'), IFNULL(DATE_FORMAT(lastWebhookAt, '%Y-%m-%d %H:%i'), 'never'), IFNULL(REPLACE(REPLACE(LEFT(lastError, 120), '\t', ' '), '\n', ' '), '-') FROM udoraconnection WHERE status = 'active' ORDER BY id"
    # Per linked Udora shop: ids, write-back value and what the last poll did.
    # The diagnostics columns exist from migration 20261218100000; before it
    # (a dry-run ahead of that migration) only the older columns are shown.
    local diag=""
    if [ "$(db_query "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'udorashoplink' AND column_name = 'lastOutcome'" 2>/dev/null)" = "1" ]; then
      diag=", IFNULL(DATE_FORMAT(lastAttemptAt, '%Y-%m-%d %H:%i'), '-'), IFNULL(lastOutcome, '-'), IFNULL(lastHttpStatus, '-'), IFNULL(lastCallPath, '-'), IFNULL(REPLACE(REPLACE(LEFT(lastErrorDetail, 160), '\t', ' '), '\n', ' '), '-')"
    fi
    _udora_q "linked Udora shops, last poll [linkId shopId udoraShopId writeBackEnabled linkedAt lastSyncAt nextPollAt pollFailures lastError${diag:+ lastAttemptAt outcome httpStatus call detail}]:" \
      "SELECT id, shopId, udoraShopId, writeBackEnabled, IFNULL(DATE_FORMAT(linkedAt, '%Y-%m-%d %H:%i'), '-'), IFNULL(DATE_FORMAT(lastSyncAt, '%Y-%m-%d %H:%i'), 'never'), IFNULL(DATE_FORMAT(nextPollAt, '%Y-%m-%d %H:%i'), '-'), pollFailures, IFNULL(REPLACE(REPLACE(LEFT(lastError, 120), '\t', ' '), '\n', ' '), '-')${diag} FROM udorashoplink WHERE status = 'linked' ORDER BY shopId, id"
    if [ "$(db_query "SELECT COUNT(*) FROM udoraconnection WHERE status = 'active'" 2>/dev/null)" != "0" ]; then
      udora_reachability || true
    fi
  fi
  _udora_q "imported orders by Requital status [shopId status count]:" \
    "SELECT co.shopId, o.status, COUNT(*) FROM channelorder co JOIN \`order\` o ON o.id = co.orderId AND o.shopId = co.shopId WHERE co.provider = 'udora' GROUP BY co.shopId, o.status ORDER BY co.shopId, o.status"
  _udora_q "imported orders by Udora status [shopId udoraStatus count]:" \
    "SELECT shopId, IFNULL(udoraStatus, 'NULL'), COUNT(*) FROM udoraorderinfo GROUP BY shopId, udoraStatus ORDER BY shopId, udoraStatus"
  _udora_q "order links by state [shopId state count]:" \
    "SELECT shopId, state, COUNT(*) FROM channelorder WHERE provider = 'udora' GROUP BY shopId, state ORDER BY shopId, state"
  _udora_q "first and last import [shopId first last]:" \
    "SELECT shopId, DATE_FORMAT(MIN(createdAt), '%Y-%m-%d %H:%i'), DATE_FORMAT(MAX(createdAt), '%Y-%m-%d %H:%i') FROM udoraorderinfo GROUP BY shopId ORDER BY shopId"
  _udora_q "merchant alerts for Udora [shopId kind jobStatus count]:" \
    "SELECT j.shopId, CASE WHEN j.idempotencyKey LIKE 'udora:co:%:new' THEN 'new-order' WHEN j.idempotencyKey LIKE 'udora:%credentials-rejected%' THEN 'token-rejected' ELSE 'still-waiting' END AS kind, j.status, COUNT(*) FROM job j WHERE j.type = 'send_merchant_whatsapp_alert' AND (j.idempotencyKey LIKE 'udora:%' OR j.idempotencyKey IN (SELECT CONCAT('channelorder:', id, ':stale-alert') FROM channelorder WHERE provider = 'udora')) GROUP BY j.shopId, kind, j.status ORDER BY j.shopId, kind, j.status"
  _udora_q "write-backs [shopId kind status count]:" \
    "SELECT shopId, kind, status, COUNT(*) FROM udorawriteback GROUP BY shopId, kind, status ORDER BY shopId, kind, status"
  _udora_q "inbox rows [shopId source status count]:" \
    "SELECT shopId, source, status, COUNT(*) FROM channelinboundevent WHERE provider = 'udora' GROUP BY shopId, source, status ORDER BY shopId, source, status"
  backend_log_counts "backend log lines about Udora polling" \
    'udora poll failed' 'udora poll internal error' 'udora open-order refresh failed' || true
  return 0
}

# slider_report <phase>: READ-ONLY evidence for the Slider integration. Shop
# ids, statuses, counts and timestamps only: never a name, phone, address,
# token, payload body or log line content. Informational; a failed query never
# fails the run.
#   - whether the platform Slider settings are set (values never printed; the
#     environment name is printed only when it is exactly sandbox/production);
#   - Slider deliveries created in the last 14 days, by delivery status and by
#     Requital order status;
#   - webhook calls ACCEPTED (one process_slider_webhook job per accepted call)
#     by reported status, and the last one received;
#   - webhook outcomes recorded by the backend (sliderwebhookcall, when that
#     table exists);
#   - open deliveries with no status change for over 2 hours;
#   - counts of backend log lines for rejected / unmatched webhook calls, and
#     the time of the last one (from pm2's own log files; content not printed).
slider_report() {
  local phase="$1" envfile="$APP_DIR/backend/.env" key val src
  echo "slider report ($phase) (read-only; shop ids, statuses, counts and times only):"
  _slider_q() {
    local label="$1" sql="$2" out
    echo "  $label"
    if out="$(db_query "$sql" 2>/dev/null)"; then
      if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
    else
      echo "    (query failed)"
    fi
  }
  echo "  platform settings [name: source]:"
  for key in SLIDER_API_KEY SLIDER_ENVIRONMENT SLIDER_WEBHOOK_TOKEN; do
    src="unset"
    if [ -f "$envfile" ] && grep -qE "^${key}=.+" "$envfile"; then src="backend/.env"; fi
    if [ "$(db_query "SELECT COUNT(*) FROM platformsetting WHERE name = '$key' AND valueEnc IS NOT NULL" 2>/dev/null)" = "1" ]; then
      src="platform admin setting (overrides .env)"
    fi
    echo "    $key: $src"
  done
  if [ -f "$envfile" ]; then
    val="$(grep -E '^SLIDER_ENVIRONMENT=' "$envfile" | tail -n 1 | cut -d= -f2- | tr -d "\"' \r" || true)"
    case "$val" in sandbox|production) echo "    SLIDER_ENVIRONMENT in backend/.env: $val" ;; esac
  fi
  # --- last 24 hours ---------------------------------------------------------
  echo "  LAST 24 HOURS:"
  if [ "$(db_query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'sliderwebhookcall'" 2>/dev/null)" = "1" ]; then
    _slider_q "  webhook calls received, last 24 hours [outcome reason tokenHeader count last]:" \
      "SELECT outcome, IFNULL(reason, '-'), IFNULL(tokenHeader, '-'), COUNT(*), DATE_FORMAT(MAX(receivedAt), '%Y-%m-%d %H:%i') FROM sliderwebhookcall WHERE receivedAt >= NOW() - INTERVAL 24 HOUR GROUP BY outcome, reason, tokenHeader ORDER BY outcome, reason, tokenHeader"
    _slider_q "  last webhook call received ever [outcome reason at]:" \
      "SELECT outcome, IFNULL(reason, '-'), DATE_FORMAT(receivedAt, '%Y-%m-%d %H:%i') FROM sliderwebhookcall ORDER BY id DESC LIMIT 1"
  else
    echo "    (no sliderwebhookcall table yet: calls are recorded from the slider_tracking migration on)"
  fi
  if [ "$(db_query "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'externaldelivery' AND column_name = 'statusChangedAt'" 2>/dev/null)" = "1" ]; then
    _slider_q "  open deliveries with no status change for over 2 hours [shopId deliveryStatus orderStatus count oldestHours lastPolled]:" \
      "SELECT o.shopId, ed.status, o.status, COUNT(*), MAX(TIMESTAMPDIFF(HOUR, COALESCE(ed.statusChangedAt, ed.createdAt), NOW())), IFNULL(DATE_FORMAT(MAX(ed.lastPolledAt), '%Y-%m-%d %H:%i'), '-') FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId WHERE ed.provider = 'slider' AND ed.status IN ('searching_rider','rider_assigned','heading_to_pickup','at_pickup','picked_up','in_transit','at_dropoff','pending') AND COALESCE(ed.statusChangedAt, ed.createdAt) < NOW() - INTERVAL 2 HOUR GROUP BY o.shopId, ed.status, o.status ORDER BY o.shopId, ed.status, o.status"
    _slider_q "  status changes in the last 24 hours [shopId deliveryStatus count]:" \
      "SELECT o.shopId, ed.status, COUNT(*) FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId WHERE ed.provider = 'slider' AND ed.statusChangedAt >= NOW() - INTERVAL 24 HOUR GROUP BY o.shopId, ed.status ORDER BY o.shopId, ed.status"
  fi
  echo "  LAST 14 DAYS:"
  _slider_q "shops with Slider on or an account id [shopId sliderEnabled hasAccountId]:" \
    "SELECT id, sliderEnabled, sliderAccountId IS NOT NULL FROM shop WHERE sliderEnabled = 1 OR sliderAccountId IS NOT NULL ORDER BY id"
  _slider_q "Slider deliveries, last 14 days [shopId deliveryStatus count]:" \
    "SELECT o.shopId, ed.status, COUNT(*) FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId WHERE ed.provider = 'slider' AND ed.createdAt >= NOW() - INTERVAL 14 DAY GROUP BY o.shopId, ed.status ORDER BY o.shopId, ed.status"
  _slider_q "  ...by Requital order status [shopId deliveryStatus orderStatus count]:" \
    "SELECT o.shopId, ed.status, o.status, COUNT(*) FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId WHERE ed.provider = 'slider' AND ed.createdAt >= NOW() - INTERVAL 14 DAY GROUP BY o.shopId, ed.status, o.status ORDER BY o.shopId, ed.status, o.status"
  _slider_q "  ...first and last dispatch [shopId first last]:" \
    "SELECT o.shopId, DATE_FORMAT(MIN(ed.createdAt), '%Y-%m-%d %H:%i'), DATE_FORMAT(MAX(ed.createdAt), '%Y-%m-%d %H:%i') FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId WHERE ed.provider = 'slider' AND ed.createdAt >= NOW() - INTERVAL 14 DAY GROUP BY o.shopId ORDER BY o.shopId"
  _slider_q "webhook calls ACCEPTED, last 14 days [shopId reportedStatus jobStatus count]:" \
    "SELECT shopId, IFNULL(JSON_UNQUOTE(JSON_EXTRACT(payload, '\$.status')), '-'), status, COUNT(*) FROM job WHERE type = 'process_slider_webhook' AND createdAt >= NOW() - INTERVAL 14 DAY GROUP BY shopId, 2, status ORDER BY shopId, 2, status"
  _slider_q "  ...last accepted call ever [shopId last]:" \
    "SELECT shopId, DATE_FORMAT(MAX(createdAt), '%Y-%m-%d %H:%i') FROM job WHERE type = 'process_slider_webhook' GROUP BY shopId ORDER BY shopId"
  _slider_q "webhook log entries (webhookevent), last 14 days [shopId eventType result count last]:" \
    "SELECT shopId, eventType, result, COUNT(*), DATE_FORMAT(MAX(createdAt), '%Y-%m-%d %H:%i') FROM webhookevent WHERE source = 'slider' AND createdAt >= NOW() - INTERVAL 14 DAY GROUP BY shopId, eventType, result ORDER BY shopId, eventType, result"
  if [ "$(db_query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'sliderwebhookcall'" 2>/dev/null)" = "1" ]; then
    _slider_q "webhook outcomes recorded by the backend, last 14 days [outcome reason count last]:" \
      "SELECT outcome, IFNULL(reason, '-'), COUNT(*), DATE_FORMAT(MAX(receivedAt), '%Y-%m-%d %H:%i') FROM sliderwebhookcall WHERE receivedAt >= NOW() - INTERVAL 14 DAY GROUP BY outcome, reason ORDER BY outcome, reason"
  fi
  _slider_q "Slider says delivered but the order is not delivered, last 14 days [shopId orderStatus count]:" \
    "SELECT o.shopId, o.status, COUNT(*) FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId WHERE ed.provider = 'slider' AND ed.status = 'delivered' AND o.status <> 'delivered' AND ed.createdAt >= NOW() - INTERVAL 14 DAY GROUP BY o.shopId, o.status ORDER BY o.shopId, o.status"
  if [ "$(db_query "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'externaldelivery' AND column_name = 'unknownStatus'" 2>/dev/null)" = "1" ]; then
    _slider_q "unknown Slider statuses parked [shopId reportedStatus count]:" \
      "SELECT o.shopId, ed.unknownStatus, COUNT(*) FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId WHERE ed.provider = 'slider' AND ed.unknownStatus IS NOT NULL GROUP BY o.shopId, ed.unknownStatus ORDER BY o.shopId, ed.unknownStatus"
    _slider_q "delivered outcomes [shopId deliveredOutcome count]:" \
      "SELECT o.shopId, IFNULL(ed.deliveredOutcome, '-'), COUNT(*) FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId WHERE ed.provider = 'slider' AND ed.status = 'delivered' AND ed.createdAt >= NOW() - INTERVAL 14 DAY GROUP BY o.shopId, ed.deliveredOutcome ORDER BY o.shopId, 2"
    _slider_q "polling [shopId open pollFailures>0 lastPolled]:" \
      "SELECT o.shopId, SUM(ed.status IN ('searching_rider','rider_assigned','heading_to_pickup','at_pickup','picked_up','in_transit','at_dropoff')), SUM(ed.pollFailures > 0), IFNULL(DATE_FORMAT(MAX(ed.lastPolledAt), '%Y-%m-%d %H:%i'), '-') FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId WHERE ed.provider = 'slider' AND ed.createdAt >= NOW() - INTERVAL 14 DAY GROUP BY o.shopId ORDER BY o.shopId"
  fi
  _slider_q "open deliveries with no status change for over 2 hours [shopId deliveryStatus orderStatus count oldestHours]:" \
    "SELECT o.shopId, ed.status, o.status, COUNT(*), MAX(TIMESTAMPDIFF(HOUR, GREATEST(ed.createdAt, IFNULL(w.lastAt, ed.createdAt)), NOW())) FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId LEFT JOIN (SELECT CAST(JSON_EXTRACT(payload, '\$.orderId') AS UNSIGNED) AS orderId, MAX(createdAt) AS lastAt FROM job WHERE type = 'process_slider_webhook' GROUP BY 1) w ON w.orderId = ed.orderId WHERE ed.provider = 'slider' AND ed.status NOT IN ('delivered', 'cancelled', 'failed') AND GREATEST(ed.createdAt, IFNULL(w.lastAt, ed.createdAt)) < NOW() - INTERVAL 2 HOUR GROUP BY o.shopId, ed.status, o.status ORDER BY o.shopId, ed.status, o.status"
  _slider_q "  ...Slider deliveries with no webhook ever accepted [shopId deliveryStatus count]:" \
    "SELECT o.shopId, ed.status, COUNT(*) FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId WHERE ed.provider = 'slider' AND ed.createdAt >= NOW() - INTERVAL 14 DAY AND NOT EXISTS (SELECT 1 FROM job j WHERE j.type = 'process_slider_webhook' AND CAST(JSON_EXTRACT(j.payload, '\$.orderId') AS UNSIGNED) = ed.orderId) GROUP BY o.shopId, ed.status ORDER BY o.shopId, ed.status"
  _slider_q "delivery orders with an address not verified on a map, last 30 days [shopId orders withSliderDelivery]:" \
    "SELECT o.shopId, COUNT(*), SUM(EXISTS (SELECT 1 FROM externaldelivery ed WHERE ed.orderId = o.id AND ed.provider = 'slider')) FROM \`order\` o WHERE o.addressUnverified = 1 AND o.orderType = 'delivery' AND o.createdAt >= NOW() - INTERVAL 30 DAY GROUP BY o.shopId ORDER BY o.shopId"
  slider_log_counts
  slider_dropoff_log_counts
  return 0
}

# Counts (never content) of backend log lines matching each pattern, read from
# the pm2 log files of the backend process (current and rotated, not gzipped).
# The paths come from `pm2 jlist` and are not printed.
# backend_log_counts <title> <pattern>...
backend_log_counts() {
  local title="$1"; shift
  local paths p pattern total last f n ts
  paths="$(pm2 jlist 2>/dev/null | node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const i = s.indexOf("[");
      let list = [];
      try { list = JSON.parse(i >= 0 ? s.slice(i) : "[]"); } catch {}
      for (const p of list) {
        if (p.name !== process.argv[1]) continue;
        const e = p.pm2_env || {};
        for (const k of ["pm_out_log_path", "pm_err_log_path"]) if (e[k]) console.log(e[k]);
      }
    });' "$PM2_BACKEND" 2>/dev/null || true)"
  echo "  $title [pattern: count, last time]:"
  if [ -z "$paths" ]; then echo "    (backend log files not found)"; return 0; fi
  for pattern in "$@"; do
    total=0; last=""
    while IFS= read -r p; do
      for f in "$p" "${p%.log}"__*.log "${p%.log}"-*.log; do
        [ -f "$f" ] || continue
        n="$(grep -c -- "$pattern" "$f" 2>/dev/null || true)"
        total=$((total + ${n:-0}))
        if [ "${n:-0}" -gt 0 ]; then
          ts="$( { grep -- "$pattern" "$f" | tail -n 1 | grep -oE '"timestamp":"[0-9T:.Z-]+"' | tail -n 1 | cut -d'"' -f4; } 2>/dev/null || true)"
          if [ -n "$ts" ] && { [ -z "$last" ] || [[ "$ts" > "$last" ]]; }; then last="$ts"; fi
        fi
      done
    done <<< "$paths"
    echo "    '$pattern': $total${last:+, last $last}"
  done
}

# payments_report <phase>: READ-ONLY evidence for card checkout failures ("We
# could not start your online payment"). Shop ids, gateways, error classes,
# HTTP statuses, provider codes, counts and times only: never a key, a message,
# a customer or an amount.
# Scan to Stock's AI reader: whether the platform key and the price settings
# are set (yes/no and where, never a value) and AI scans by outcome. Counts,
# token sums and the estimated cost only; no document content exists to print.
# integration_switch_report <phase>: READ-ONLY. Where each platform-wide
# integration switch comes from (platform setting, backend/.env, the backend
# process's own environment, or unset) and, for noon, whether backend/.env turns
# it on. Set/unset and on/off only: never a value.
integration_switch_report() {
  local phase="$1" envfile="$APP_DIR/backend/.env" key src pm2keys
  echo "integration switch report ($phase) (read-only; set/unset only, no values):"
  pm2keys="$(pm2 jlist 2>/dev/null | node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const i = s.indexOf("[");
      let list = [];
      try { list = JSON.parse(i >= 0 ? s.slice(i) : "[]"); } catch {}
      for (const p of list) {
        if (p.name !== process.argv[1]) continue;
        const e = p.pm2_env || {};
        for (const k of ["NOON_MARKETPLACE_ENABLED", "DELIVEROO_ENVIRONMENT"]) {
          const v = (e.env && e.env[k]) ?? e[k];
          if (typeof v === "string" && v.trim() !== "") console.log(k);
        }
      }
    });' "$PM2_BACKEND" 2>/dev/null || true)"
  for key in NOON_MARKETPLACE_ENABLED DELIVEROO_ENVIRONMENT; do
    src="unset"
    case $'\n'"$pm2keys"$'\n' in *$'\n'"$key"$'\n'*) src="backend process environment" ;; esac
    if [ -f "$envfile" ] && grep -qE "^${key}=.+" "$envfile"; then src="backend/.env"; fi
    if [ "$(db_query "SELECT COUNT(*) FROM platformsetting WHERE name = '$key' AND valueEnc IS NOT NULL" 2>/dev/null)" = "1" ]; then
      src="platform admin setting (overrides .env)"
    fi
    echo "  $key: $src"
  done
  if [ -f "$envfile" ] && grep -qiE "^NOON_MARKETPLACE_ENABLED=[[:space:]]*(1|true|on)[[:space:]]*$" "$envfile"; then
    echo "  noon switch on in backend/.env: yes"
  else
    echo "  noon switch on in backend/.env: no"
  fi
  return 0
}

scan_ai_report() {
  local phase="$1" envfile="$APP_DIR/backend/.env" key src out
  echo "scan ai report ($phase) (read-only; set/unset, outcomes, counts and token sums only):"
  echo "  platform settings [name: source]:"
  for key in ANTHROPIC_API_KEY SCAN_AI_MODEL SCAN_AI_INPUT_USD_PER_MTOK SCAN_AI_OUTPUT_USD_PER_MTOK SCAN_AI_MONTHLY_LIMIT_DEFAULT SCAN_AI_MAX_PAGES; do
    src="unset (code default)"
    if [ -f "$envfile" ] && grep -qE "^${key}=.+" "$envfile"; then src="backend/.env"; fi
    if [ "$(db_query "SELECT COUNT(*) FROM platformsetting WHERE name = '$key' AND valueEnc IS NOT NULL" 2>/dev/null)" = "1" ]; then
      src="platform admin setting (overrides .env)"
    fi
    echo "    $key: $src"
  done
  if [ "$(db_query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'scanaiusage'" 2>/dev/null)" != "1" ]; then
    echo "  (no scanaiusage table yet)"
    return 0
  fi
  echo "  AI scans ever [outcome documentType count inputTokens outputTokens estimatedCostUsd first last]:"
  if out="$(db_query "SELECT outcome, documentType, COUNT(*), IFNULL(SUM(inputTokens), 0), IFNULL(SUM(outputTokens), 0), IFNULL(SUM(estimatedCostUsd), 0), DATE_FORMAT(MIN(createdAt), '%Y-%m-%d %H:%i'), DATE_FORMAT(MAX(createdAt), '%Y-%m-%d %H:%i') FROM scanaiusage GROUP BY outcome, documentType ORDER BY outcome, documentType" 2>/dev/null)"; then
    if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
  else
    echo "    (query failed)"
  fi
  return 0
}

# These three reports set NODE_ENV=production: outside production the backend's
# outbound guard (common/outbound-guard.ts) refuses to call Deliveroo.
# deliveroo_auth_report <env>: ONE token request to Deliveroo's token host with
# Requital's platform credentials for that environment. Only the script's single
# result line is printed (OK / FAIL with the HTTP status / NOT CONFIGURED); the
# script never prints a credential, the token or a body, and anything else it
# writes is dropped by the filter.
deliveroo_auth_report() {
  local env="$1" out
  echo "deliveroo auth check ($env) (one token request; result line only):"
  out="$(cd "$APP_DIR/backend" && timeout 60 env NODE_ENV=production npx --no-install ts-node -r tsconfig-paths/register scripts/deliveroo-auth-check.ts "$env" 2>/dev/null \
    | grep -E '^deliveroo (sandbox|production) auth: (OK \(HTTP 200, token received\)|NOT CONFIGURED|FAIL \((HTTP [0-9]{3}(, [a-z_]{1,40})?|network: [A-Za-z]{1,40})\))$')" || true
  out="${out%%$'\n'*}"
  echo "  ${out:-deliveroo $env auth: FAIL (no result)}"
  return 0
}

# deliveroo_brand_report <env> <siteId>: ONE Get Site Brand ID call (one token
# request plus one GET) with Requital's platform credentials. Only the script's
# single result line is printed: FOUND brand <id> / NOT FOUND / FAIL with the
# HTTP status / NOT CONFIGURED. Never a credential, the token or a body.
deliveroo_brand_report() {
  local env="$1" site="$2" out
  echo "deliveroo brand lookup ($env, site $site) (one read-only call; result line only):"
  out="$(cd "$APP_DIR/backend" && timeout 60 env NODE_ENV=production npx --no-install ts-node -r tsconfig-paths/register scripts/deliveroo-brand-lookup.ts "$env" "$site" 2>/dev/null \
    | grep -E '^deliveroo (sandbox|production) brand lookup site [A-Za-z0-9._:-]{1,64}: (FOUND brand [A-Za-z0-9][A-Za-z0-9._:-]{0,190} \(HTTP 200\)|NOT CONFIGURED|NOT FOUND \(HTTP [0-9]{3}(, [a-z_]{1,40})?\)|FAIL \(([a-z_]{1,40}|HTTP [0-9]{3})(, [a-z_]{1,40})?\))$')" || true
  out="${out%%$'\n'*}"
  echo "  ${out:-deliveroo $env brand lookup site $site: FAIL (no result)}"
  return 0
}

# deliveroo_connection_report <env> <siteId>: the Retail "Turn on" connection
# test ONCE (one token request plus Get Site Brand ID) with Requital's platform
# credentials. Only the script's single result line is printed: OK / FAIL with
# the HTTP status / NOT CONFIGURED. Never a credential, the token or a body.
deliveroo_connection_report() {
  local env="$1" site="$2" out
  echo "deliveroo connection test ($env, site $site) (one read-only call; result line only):"
  out="$(cd "$APP_DIR/backend" && timeout 60 env NODE_ENV=production npx --no-install ts-node -r tsconfig-paths/register scripts/deliveroo-connection-test.ts "$env" "$site" 2>/dev/null \
    | grep -E '^deliveroo (sandbox|production) connection test site [A-Za-z0-9._:-]{1,64}: (OK \(HTTP 200\)|NOT CONFIGURED|FAIL \((HTTP [0-9]{3}|no response)(, [a-z_]{1,40})?\))$')" || true
  out="${out%%$'\n'*}"
  echo "  ${out:-deliveroo $env connection test site $site: FAIL (no result)}"
  return 0
}

# Staff accounts and the rider flag, so a release that touches roles can be
# checked against production without opening the database. Shop ids, role names
# and counts only: no user id, name, email or phone.
staff_report() {
  local phase="$1"
  echo "staff report ($phase) (read-only; shop ids, roles and counts only):"
  _staff_q() {
    local label="$1" sql="$2" out
    echo "  $label"
    if out="$(db_query "$sql" 2>/dev/null)"; then
      if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
    else
      echo "    (query failed)"
    fi
  }
  _staff_q "accounts [shopId role total owners switchedOff canAlsoDeliver invitePending]:" \
    "SELECT shopId, role, COUNT(*), IFNULL(SUM(isOwner), 0), SUM(disabledAt IS NOT NULL), SUM(canDeliver), SUM(invitePending) FROM user GROUP BY shopId, role ORDER BY shopId, role"
  _staff_q "shops with an admin but not exactly one owner [shopId owners]:" \
    "SELECT shopId, IFNULL(SUM(isOwner), 0) FROM user GROUP BY shopId HAVING SUM(role = 'admin') > 0 AND IFNULL(SUM(isOwner), 0) <> 1 ORDER BY shopId"
  _staff_q "accounts older than the new roles that hold one [shopId role count]:" \
    "SELECT shopId, role, COUNT(*) FROM user WHERE createdAt < '2026-12-23' AND role IN ('manager', 'cashier', 'rider') GROUP BY shopId, role ORDER BY shopId, role"
  _staff_q "staff changes made in the panel, last 30 days [shopId action count]:" \
    "SELECT shopId, action, COUNT(*) FROM auditlog WHERE action LIKE 'staff.%' AND createdAt >= NOW() - INTERVAL 30 DAY GROUP BY shopId, action ORDER BY shopId, action"
  _staff_q "rider_accounts overrides [shopId enabled]:" \
    "SELECT shopId, enabled FROM shopfeatureoverride WHERE featureKey = 'rider_accounts' ORDER BY shopId"
  return 0
}

# clear_sent_messages: ONCE, on the release that adds the script, after its backup was
# restored and checked: the text of emails and WhatsApp messages that were already sent
# is removed, the rows stay. The only report step that writes. Counts only.
clear_sent_messages() {
  local out
  echo "text of sent messages (the backup of this run is made and checked; counts only):"
  out="$(cd "$APP_DIR/backend" && timeout 600 env NODE_ENV=production npx --no-install ts-node -r tsconfig-paths/register scripts/clear-sent-messages.ts 2>/dev/null \
    | grep -E '^sent messages (before|after|cleared):( [A-Za-z]+=[0-9]+)+$|^sent messages: FAIL \([A-Za-z]+\)$')" || true
  if [ -n "$out" ]; then printf '%s\n' "$out" | sed 's/^/  /'; else echo "  (no result)"; fi
  return 0
}

# maps_report <phase>: is Google refusing the map, and when did staff last get the
# warning email. Error names, counts and times only.
maps_report() {
  local phase="$1" out
  echo "maps report ($phase) (read-only; error names, counts and times only):"
  echo "  refused in the last 7 days [error shops reports lastSeen]:"
  if out="$(db_query "SELECT code, COUNT(DISTINCT shopId), SUM(hitCount), MAX(lastSeenAt) FROM mapserrorlog WHERE hitCount > 0 AND lastSeenAt >= NOW() - INTERVAL 7 DAY GROUP BY code ORDER BY code" 2>/dev/null)"; then
    if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
  else
    echo "    (query failed)"
  fi
  out="$(db_query "SELECT MAX(sentAt) FROM platformalert WHERE name = 'maps_refused'" 2>/dev/null)" || out="(query failed)"
  echo "  last warning email: ${out:-never}"
  return 0
}

# health_report <phase>: what the health check inside the app found in the last week.
# Part names, times and whether an email went out. READ ONLY.
health_report() {
  local phase="$1" out
  echo "health report ($phase) (read-only; parts and times only):"
  echo "  problems in the last 7 days [part startedAt endedAt emailed quiet]:"
  if out="$(db_query "SELECT part, startedAt, IFNULL(endedAt, 'still open'), startNotifiedAt IS NOT NULL, quiet FROM platformincident WHERE startedAt >= NOW() - INTERVAL 7 DAY ORDER BY id DESC LIMIT 30" 2>/dev/null)"; then
    if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
  else
    echo "    (not there yet)"
  fi
  echo "  parts looked at [part badInARow goodInARow lastLooked]:"
  if out="$(db_query "SELECT part, badStreak, goodStreak, checkedAt FROM platformhealthpart ORDER BY part" 2>/dev/null)"; then
    if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
  else
    echo "    (not there yet)"
  fi
  return 0
}

# Customer accounts and the orders on them that are older than the account. Shop ids
# and counts only: names and email addresses are compared inside the database and
# never printed.
customer_account_report() {
  local phase="$1" out
  echo "customer account report ($phase) (read-only; shop ids and counts only):"
  echo "  [shopId accounts accountsWithOlderOrders olderOrders sameEmail otherEmail otherEmailAndOtherName noEmailToCompare noEmailAndOtherName closedAccounts]:"
  if out="$(db_query "SELECT c.shopId, SUM(c.passwordHash IS NOT NULL), IFNULL(SUM(e.n > 0), 0), IFNULL(SUM(e.n), 0), IFNULL(SUM(e.same > 0), 0), IFNULL(SUM(e.same = 0 AND e.mails > 0), 0), IFNULL(SUM(e.same = 0 AND e.mails > 0 AND e.names = 0), 0), IFNULL(SUM(e.same = 0 AND e.mails = 0), 0), IFNULL(SUM(e.same = 0 AND e.mails = 0 AND e.names = 0), 0), SUM(c.passwordHash IS NULL) FROM customer c LEFT JOIN (SELECT o.customerId, COUNT(*) AS n, IFNULL(SUM(o.customerEmail = a.email OR o.customerEmail = a.verifiedEmail), 0) AS same, IFNULL(SUM(o.customerEmail <> ''), 0) AS mails, SUM(TRIM(o.customerName) = TRIM(a.name)) AS names FROM \`order\` o JOIN customer a ON a.id = o.customerId WHERE a.passwordHash IS NOT NULL AND o.createdAt < a.registeredAt GROUP BY o.customerId) e ON e.customerId = c.id WHERE c.registeredAt IS NOT NULL GROUP BY c.shopId ORDER BY c.shopId" 2>/dev/null)"; then
    if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
  else
    echo "    (query failed)"
  fi
  return 0
}

# Which live shops a change to the look of a section touches. Shop ids and the
# section's own layout settings only.
theme_report() {
  local phase="$1" out
  echo "theme report ($phase) (read-only; shop ids and layout settings only):"
  echo "  collection tiles on published themes [shopId columns shape style page width]:"
  if out="$(db_query "SELECT t.shopId, IFNULL(s.cols, 4), IFNULL(s.shape, 'square'), IFNULL(s.style, 'tiles'), IFNULL(JSON_UNQUOTE(JSON_EXTRACT(COALESCE(t.publishedConfig, t.config), '\$.globalSettings.pageLayout')), '-') FROM theme t, JSON_TABLE(COALESCE(t.publishedConfig, t.config), '\$.sections[*]' COLUMNS (kind VARCHAR(40) PATH '\$.type', shown VARCHAR(8) PATH '\$.visible', cols VARCHAR(8) PATH '\$.settings.columns', shape VARCHAR(16) PATH '\$.settings.aspectRatio', style VARCHAR(16) PATH '\$.settings.displayStyle')) s WHERE t.isPublished = 1 AND t.deletedAt IS NULL AND s.kind = 'featured_collections' AND s.shown = 'true' ORDER BY t.shopId" 2>/dev/null)"; then
    if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
  else
    echo "    (query failed)"
  fi
  return 0
}

# Which live shops promise a delivery time on their product pages, and whether anything
# (notice, no same-day delivery) makes it untrue. 30 60 minutes is the column default.
delivery_time_report() {
  local phase="$1" out
  echo "delivery time report ($phase) (read-only; shop ids, public shop names, settings and counts only):"
  echo "  published shops [shopId from to unit noticeMinutes sameDay branchesDelivering products productsWithOwnTime productsWithNotice]:"
  if out="$(db_query "SELECT s.id, s.estimatedDeliveryTimeFrom, s.estimatedDeliveryTimeTo, s.estimatedDeliveryTimeUnit, IFNULL((SELECT MAX(l.leadMinutes) FROM fulfilmentlimit l WHERE l.shopId = s.id AND l.orderType = 'delivery'), 0), s.allowSameDayOrders, (SELECT COUNT(*) FROM outlet o WHERE o.shopId = s.id AND o.active = 1 AND o.deliveryEnabled = 1), COUNT(p.id), IFNULL(SUM(p.estimatedDeliveryTimeFrom IS NOT NULL), 0), IFNULL(SUM(p.leadMinutes > 0), 0) FROM shop s LEFT JOIN product p ON p.shopId = s.id AND p.isGiftCard = 0 WHERE s.published = 1 GROUP BY s.id ORDER BY s.id" 2>/dev/null)"; then
    if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
  else
    echo "    (query failed)"
  fi
  # The name and address are what the shop itself shows the public; nothing about a person.
  echo "  their public shop fronts [shopId subdomain customDomain name]:"
  if out="$(db_query "SELECT s.id, s.subdomain, IFNULL(IF(s.customDomainStatus = 'verified', s.customDomain, NULL), '-'), IFNULL(NULLIF(s.displayName, ''), s.name) FROM shop s WHERE s.published = 1 ORDER BY s.id" 2>/dev/null)"; then
    if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
  else
    echo "    (query failed)"
  fi
  return 0
}

payments_report() {
  local phase="$1"
  echo "payments report ($phase) (read-only; shop ids, gateways, error classes and counts only):"
  _pay_q() {
    local label="$1" sql="$2" out
    echo "  $label"
    if out="$(db_query "$sql" 2>/dev/null)"; then
      if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
    else
      echo "    (query failed)"
    fi
  }
  _pay_q "card processor rows [shopId provider enabled credentialStatus statusAt alertedAt]:" \
    "SELECT shopId, provider, enabled, IFNULL(credentialStatus, '-'), IFNULL(DATE_FORMAT(credentialStatusAt, '%Y-%m-%d %H:%i'), '-'), IFNULL(DATE_FORMAT(credentialAlertedAt, '%Y-%m-%d %H:%i'), '-') FROM shoppaymentprovider WHERE provider IN ('nomod', 'stripe') AND (enabled = 1 OR credentialStatus IS NOT NULL) ORDER BY shopId, provider"
  _pay_q "orders auto-cancelled after a gateway failure, last 30 days [shopId gateway count first last]:" \
    "SELECT shopId, IFNULL(JSON_UNQUOTE(JSON_EXTRACT(metadata, '\$.gateway')), '-'), COUNT(*), DATE_FORMAT(MIN(createdAt), '%Y-%m-%d %H:%i'), DATE_FORMAT(MAX(createdAt), '%Y-%m-%d %H:%i') FROM auditlog WHERE action = 'order.status_changed' AND JSON_UNQUOTE(JSON_EXTRACT(metadata, '\$.reason')) = 'payment_gateway_failure' AND createdAt >= NOW() - INTERVAL 30 DAY GROUP BY shopId, 2 ORDER BY shopId, 2"
  _pay_q "online card orders by payment status, last 30 days [shopId status paymentStatus count]:" \
    "SELECT shopId, status, paymentStatus, COUNT(*) FROM \`order\` WHERE paymentMethod = 'card_online' AND createdAt >= NOW() - INTERVAL 30 DAY GROUP BY shopId, status, paymentStatus ORDER BY shopId, status, paymentStatus"
  _pay_q "unpaid online orders of every age that still show as orders [shopId method status count oldest newest]:" \
    "SELECT shopId, paymentMethod, status, COUNT(*), DATE_FORMAT(MIN(createdAt), '%Y-%m-%d'), DATE_FORMAT(MAX(createdAt), '%Y-%m-%d') FROM \`order\` WHERE paymentMethod IN ('card_online', 'tabby', 'tamara', 'paypal') AND paymentStatus = 'unpaid' AND channel = 'storefront' GROUP BY shopId, paymentMethod, status ORDER BY shopId, paymentMethod, status"
  _pay_q "abandoned cart reminders, shops that are open to the public [shopId on waitMinutes]:" \
    "SELECT s.id, COALESCE(o.enabled, COALESCE(pf.entitled, 1) AND s.notifyAbandonedCart), s.abandonedCartWindowMinutes FROM shop s LEFT JOIN shopfeatureoverride o ON o.shopId = s.id AND o.featureKey = 'abandoned_cart_recovery' LEFT JOIN shopsubscription ss ON ss.shopId = s.id LEFT JOIN planfeature pf ON pf.planId = ss.planId AND pf.featureKey = 'abandoned_cart_recovery' WHERE s.published = 1 AND s.suspendedAt IS NULL ORDER BY s.id"
  gateway_failure_log_summary
  echo "  how online payments ended at shop 11 (counts and fixed words only):"
  timeout 90 node "$SELF_DIR/lib/card-report.js" "$APP_DIR" 11 2>/dev/null | sed 's/^/  /' || echo "    (skipped)"
  return 0
}

# Aggregates the backend's own structured lines for a failed gateway session and
# a rejected key, last 30 days: [event shopId gateway errorClass status
# providerCode count last]. Parsed fields only; no line content is printed.
gateway_failure_log_summary() {
  local paths
  paths="$(pm2 jlist 2>/dev/null | node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const i = s.indexOf("[");
      let list = [];
      try { list = JSON.parse(i >= 0 ? s.slice(i) : "[]"); } catch {}
      for (const p of list) {
        if (p.name !== process.argv[1]) continue;
        const e = p.pm2_env || {};
        for (const k of ["pm_out_log_path", "pm_err_log_path"]) if (e[k]) console.log(e[k]);
      }
    });' "$PM2_BACKEND" 2>/dev/null || true)"
  echo "  backend log lines, last 30 days [event shopId gateway errorClass status providerCode count last]:"
  if [ -z "$paths" ]; then echo "    (backend log files not found)"; return 0; fi
  local files=() p f
  while IFS= read -r p; do
    for f in "$p" "${p%.log}"__*.log "${p%.log}"-*.log; do [ -f "$f" ] && files+=("$f"); done
  done <<< "$paths"
  [ "${#files[@]}" -gt 0 ] || { echo "    (none)"; return 0; }
  grep -h -e 'payment session could not be created' -e 'payment credentials rejected by provider' -e 'auto-cancel after a gateway failure FAILED' "${files[@]}" 2>/dev/null | node -e '
    const since = Date.now() - 30 * 86400000;
    const agg = new Map();
    const clip = (v) => (v === undefined || v === null ? "-" : String(v).replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 40) || "-");
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      for (const line of s.split("\n")) {
        const i = line.indexOf("{");
        if (i < 0) continue;
        let o;
        try { o = JSON.parse(line.slice(i)); } catch { continue; }
        const t = Date.parse(o.timestamp || "");
        if (!Number.isFinite(t) || t < since) continue;
        const msg = String(o.message || "");
        const ev = msg.includes("could not be created") ? "session_failed" : msg.includes("credentials rejected") ? "key_rejected" : msg.includes("auto-cancel") ? "autocancel_failed" : null;
        if (!ev) continue;
        const key = [ev, clip(o.shopId), clip(o.gateway ?? o.provider), clip(o.errorClass), clip(o.status), clip(o.providerCode)].join(" ");
        const cur = agg.get(key) || { n: 0, last: "" };
        cur.n++;
        if (o.timestamp > cur.last) cur.last = o.timestamp;
        agg.set(key, cur);
      }
      if (agg.size === 0) console.log("    (none)");
      for (const [k, v] of [...agg.entries()].sort()) console.log("    " + k + " " + v.n + " " + String(v.last).slice(0, 16));
    });' 2>/dev/null || echo "    (could not read)"
}

# The Slider dropoff lookup: tiers matched and lookups that found nothing (the
# "No location found" 404 was never logged before this line existed).
slider_dropoff_log_counts() {
  backend_log_counts "backend log lines about Slider dropoff lookups" \
    'Slider dropoff geocoded' 'Slider dropoff not found' '"tier":"full"' '"tier":"building"' '"tier":"area"' '"tier":"locality"' 'No location found for that search'
}

slider_log_counts() {
  backend_log_counts "backend log lines about Slider webhooks" \
    'Slider webhook rejected' 'Slider webhook for unknown order' 'Slider webhook' 'SliderWebhookHandler'
}

# Can this server reach Udora at all? GET /apiseller/ping/check is the one
# documented call with NO authentication (docs: "security": []), so no token is
# ever sent. Prints the DNS answer count, the HTTP status and the connect / TLS
# / total times, or curl's exit code and its class when there is no answer.
udora_reachability() {
  local dns out rc
  dns="$(getent ahosts apis.udora.com 2>/dev/null | awk '{print $1}' | sort -u | wc -l | tr -d ' ')"
  out="$(curl -sS -o /dev/null -m 15 -w '%{http_code} connect=%{time_connect}s tls=%{time_appconnect}s total=%{time_total}s' 'https://apis.udora.com/apiseller/ping/check?say=hello' 2>/dev/null)" && rc=0 || rc=$?
  echo "  reachability from this server (no token sent; GET /apiseller/ping/check):"
  echo "    DNS addresses for apis.udora.com: ${dns:-0}"
  if [ "$rc" -eq 0 ]; then
    echo "    HTTP $out"
  else
    local cls="other"
    case "$rc" in
      6) cls="DNS (could not resolve host)" ;;
      7) cls="connect refused or unreachable" ;;
      28) cls="timeout" ;;
      35|60|51|58|77|90|91) cls="TLS" ;;
      52|56) cls="connection dropped" ;;
    esac
    echo "    no answer: curl exit $rc ($cls)"
  fi
}

# host_routing_report <label>: read-only. Asks the LOCAL storefront
# (127.0.0.1:$PORT_STOREFRONT, never Caddy or the internet) what it answers for
# the platform host and for shop hosts, by Host header, so the requital.io
# landing page (storefront/lib/platform-home.ts) can be checked before Caddy
# sends real traffic there. GET only. Prints the status code, a redirect
# target, and which kind of page answered (the landing page is <body class="lp">);
# never page content. A merchant's custom domain is named by shop id only.
_host_probe() {
  # _host_probe <label> <host> <path> <expected kind>
  local tmp hdr code loc kind verdict
  tmp="$(mktemp)"; hdr="$(mktemp)"
  code="$(curl -s -o "$tmp" -D "$hdr" -w '%{http_code}' --max-time 10 -H "Host: $2" "http://127.0.0.1:$PORT_STOREFRONT$3" 2>/dev/null || true)"
  loc="$(tr -d '\r' < "$hdr" | sed -n 's/^[Ll]ocation: //p' | sed -n '1p')"
  if grep -q '<body class="lp"' "$tmp" 2>/dev/null; then kind=landing
  elif grep -qi '<html' "$tmp" 2>/dev/null; then kind=other-html
  elif [ -s "$tmp" ]; then kind=text
  else kind=empty; fi
  rm -f "$tmp" "$hdr"
  case "$4" in
    landing) [ "$code" = 200 ] && [ "$kind" = landing ] && verdict=OK || verdict=UNEXPECTED ;;
    shop) [ "$code" = 200 ] && [ "$kind" = other-html ] && verdict=OK || verdict=UNEXPECTED ;;
    text) [ "$code" = 200 ] && [ "$kind" = text ] && verdict=OK || verdict=UNEXPECTED ;;
    301:*) [ "$code" = 301 ] && [ "$loc" = "${4#301:}" ] && verdict=OK || verdict=UNEXPECTED ;;
    *) verdict=- ;;
  esac
  printf '    %-34s %-4s %-11s %s %s\n' "$1" "${code:-000}" "$kind" "${loc:--}" "$verdict"
}

host_routing_report() {
  echo "host routing report ($1) (read-only; local storefront by Host header; GET only):"
  echo "    [probe status page location verdict]"
  _host_probe "requital.io /" "requital.io" "/" landing
  _host_probe "requital.io /robots.txt" "requital.io" "/robots.txt" text
  _host_probe "requital.io /login" "requital.io" "/login" "301:https://admin.requital.io/login"
  _host_probe "www.requital.io /" "www.requital.io" "/" "301:https://requital.io/"
  if [ -n "${SMOKE_SLUG:-}" ]; then
    _host_probe "shop subdomain (smoke shop) /" "$SMOKE_SLUG.requital.io" "/" shop
  fi
  local row id dom
  row="$(db_query "SELECT id, customDomain FROM shop WHERE customDomainStatus = 'verified' AND customDomain IS NOT NULL AND suspendedAt IS NULL AND published = 1 ORDER BY id LIMIT 1" 2>/dev/null | sed -n '1p')"
  id="${row%%$'\t'*}"; dom="${row#*$'\t'}"
  case "$dom" in
    *[!a-z0-9.-]*|'') echo "    custom domain: none verified and published" ;;
    *) _host_probe "custom domain of shop $id /" "$dom" "/" shop ;;
  esac
}

resolve_smoke_slug() {
  SMOKE_SLUG="${SMOKE_SHOP_SLUG:-}"
  if [ -z "$SMOKE_SLUG" ]; then
    SMOKE_SLUG="$(db_query 'SELECT subdomain FROM shop WHERE id=1' | sed -n '1p')"
  fi
  case "$SMOKE_SLUG" in
    ''|*[!a-z0-9-]*)
      fail "cannot pick a shop for the smoke test (got '${SMOKE_SLUG}'). By default shop id 1 is used; if it was deleted, renamed to something unusual or is suspended, set SMOKE_SHOP_SLUG=<subdomain of a live, published shop> in the environment of this run (for the workflow path: export it in /home/deploy/.profile or the deploy user's environment) and run again." ;;
  esac
}

smoke_redirect_map() {
  local headers
  headers="$(curl -s -D - -o /dev/null --max-time 10 "http://127.0.0.1:$PORT_BACKEND/public/$SMOKE_SLUG/redirects/map" || true)"
  # No pipelines here: an early-exiting reader under pipefail would turn a
  # large header block into a spurious failure (SIGPIPE, status 141).
  local first="${headers%%$'\n'*}"
  case "$first" in *" 200"*) ;; *) fail "redirect-map smoke: expected HTTP 200 for /public/$SMOKE_SLUG/redirects/map." ;; esac
  grep -qi '^etag:' <<< "$headers" || fail "redirect-map smoke: no ETag header."
  note "redirect map: 200 with ETag"
}

# snapshot_logs <name> <file> / scan_logs <name> <baseline-file>
snapshot_logs() { pm2 logs "$1" --nostream --lines 50 > "$2" 2>&1 || true; }
scan_logs() {
  local name="$1" baseline="$2" now fresh errs
  now="$WORK_DIR/logs-now-$name"
  pm2 logs "$name" --nostream --lines 50 > "$now" 2>&1 || true
  # Only lines that were not already in the pre-restart snapshot count: the log
  # holds a benign stale "Cannot find module" entry from before dist/ existed.
  fresh="$(grep -vxFf "$baseline" "$now" || true)"
  rm -f "$now"
  if grep -q 'Cannot find module' <<< "$fresh"; then
    fail "$name log shows 'Cannot find module' after restart."
  fi
  errs="$(grep -ci 'error' <<< "$fresh" || true)"
  note "$name: $errs new log line(s) mentioning 'error' (content not printed)"
}

check_backup_log() {
  local tailtext=""
  [ ! -f "$BACKUP_DIR/backup.log" ] || tailtext="$(tail -n 20 "$BACKUP_DIR/backup.log")"
  case "$tailtext" in
    *FAILED:*) echo "WARNING: backup.log tail contains FAILED: (not caused by this deploy; investigate separately)." ;;
    *) note "backup.log: no recent FAILED:" ;;
  esac
}

# ---- env fingerprints ----------------------------------------------------------------------------------

ENV_FILES=("backend/.env" "admin/.env.local" "storefront/.env.local")
env_fingerprints() {
  local f
  for f in "${ENV_FILES[@]}"; do
    if [ -f "$APP_DIR/$f" ]; then
      echo "$f $(md5sum < "$APP_DIR/$f" | cut -c1-8)"
    else
      echo "$f absent"
    fi
  done
}

# deliveroo_orders_report <phase>: READ-ONLY evidence for the Deliveroo Picking
# test orders of the TEST shop only (shop 1, sandbox orders, newest 16): item
# codes, quantities, amounts, statuses, times and stock. Of a stored webhook the
# order's field NAMES and its items' codes, quantities and prices are listed.
# No customer data.
deliveroo_orders_report() {
  local phase="$1" ids
  echo "deliveroo sandbox orders report ($phase) (read-only; test shop only; codes, amounts, statuses and times):"
  if [ "$(db_query "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'deliverooorder' AND column_name = 'snapshotJson'" 2>/dev/null)" != "1" ]; then
    echo "  (no order sync columns yet)"
    return 0
  fi
  _deliveroo_q() {
    local label="$1" sql="$2" out
    echo "  $label"
    if out="$(db_query "$sql" 2>/dev/null)"; then
      if [ -n "$out" ]; then printf '%s\n' "$out" | tr '\t' ' ' | sed 's/^/    /'; else echo "    (none)"; fi
    else
      echo "    (query failed)"
    fi
  }
  ids="(SELECT id FROM (SELECT id FROM deliverooorder WHERE shopId = 1 AND environment = 'sandbox' ORDER BY id DESC LIMIT 16) x)"
  _deliveroo_q "start picking [display orderId status riderFlow riderStatus firstEventAt sentAt attempts retryAt error moreTime]:" \
    "SELECT d.displayId, IFNULL(co.orderId, '-'), IFNULL(d.status, '-'), IFNULL(d.riderFlow, '-'), IFNULL(d.riderStatus, '-'), DATE_FORMAT(co.receivedAt, '%m-%d %H:%i:%s'), IFNULL(DATE_FORMAT(d.startPickingAt, '%m-%d %H:%i:%s'), 'never'), d.startPickingAttempts, IFNULL(DATE_FORMAT(d.startPickingRetryAt, '%H:%i:%s'), '-'), IFNULL(d.startPickingError, '-'), IFNULL(d.moreTimeMinutes, '-') FROM deliverooorder d LEFT JOIN channelorder co ON co.connectionId = d.connectionId AND co.externalOrderId = d.externalOrderId WHERE d.id IN $ids ORDER BY d.id"
  _deliveroo_q "stored snapshot [display version applied at upstreamMs readBack retired error total discount changed lines]:" \
    "SELECT d.displayId, d.snapshotVersion, d.appliedVersion, IFNULL(DATE_FORMAT(d.snapshotAt, '%m-%d %H:%i:%s'), '-'), IFNULL(d.upstreamUpdatedMs, '-'), d.readBack, IFNULL(JSON_LENGTH(d.retiredIdsJson), 0), IFNULL(d.syncError, '-'), IFNULL(JSON_EXTRACT(d.snapshotJson, '\$.totalMinor'), '-'), IFNULL(JSON_EXTRACT(d.snapshotJson, '\$.discountMinor'), '-'), IFNULL(JSON_EXTRACT(d.snapshotJson, '\$.changed'), '-'), IFNULL((SELECT GROUP_CONCAT(CONCAT(j.x, 'x', j.q, '@', j.p) SEPARATOR ',') FROM JSON_TABLE(d.snapshotJson, '\$.lines[*]' COLUMNS (x VARCHAR(64) PATH '\$.externalItemId', q INT PATH '\$.quantity', p INT PATH '\$.unitPriceMinor')) j), '-') FROM deliverooorder d WHERE d.id IN $ids ORDER BY d.id"
  _deliveroo_q "stored item ids [display first8ofId code quantity]:" \
    "SELECT d.displayId, LEFT(j.i, 8), IFNULL(j.x, '-'), j.q FROM deliverooorder d, JSON_TABLE(d.itemsJson, '\$[*]' COLUMNS (i VARCHAR(64) PATH '\$.id', x VARCHAR(64) PATH '\$.plu', q INT PATH '\$.quantity')) j WHERE d.id IN $ids ORDER BY d.id"
  _deliveroo_q "Requital orders [orderId display status total tax consumed lines(product x quantity @ price)]:" \
    "SELECT o.id, d.displayId, o.status, o.total, IFNULL(o.taxAmount, '-'), o.consumptionRecordedAt IS NOT NULL, (SELECT GROUP_CONCAT(CONCAT(oi.productId, 'x', oi.quantity, '@', oi.priceAtPurchase)) FROM orderitem oi WHERE oi.orderId = o.id) FROM deliverooorder d JOIN channelorder co ON co.connectionId = d.connectionId AND co.externalOrderId = d.externalOrderId JOIN \`order\` o ON o.id = co.orderId AND o.shopId = 1 WHERE d.id IN $ids ORDER BY o.id"
  _deliveroo_q "timeline [orderId action count first last]:" \
    "SELECT a.entityId, a.action, COUNT(*), DATE_FORMAT(MIN(a.createdAt), '%m-%d %H:%i:%s'), DATE_FORMAT(MAX(a.createdAt), '%m-%d %H:%i:%s') FROM auditlog a JOIN channelorder co ON co.orderId = a.entityId AND co.shopId = 1 JOIN deliverooorder d ON d.connectionId = co.connectionId AND d.externalOrderId = co.externalOrderId WHERE a.shopId = 1 AND a.entityType = 'order' AND d.id IN $ids GROUP BY a.entityId, a.action ORDER BY a.entityId, 4"
  _deliveroo_q "rider and other events, last 3 days [kind type riderStatus display count last]:" \
    "SELECT e.kind, IFNULL(e.eventType, '-'), IFNULL(JSON_UNQUOTE(JSON_EXTRACT(e.summaryJson, '\$.riderStatus')), '-'), IFNULL(d.displayId, '-'), COUNT(*), DATE_FORMAT(MAX(e.receivedAt), '%m-%d %H:%i:%s') FROM deliverooevent e LEFT JOIN deliverooorder d ON d.shopId = 1 AND d.environment = 'sandbox' AND d.externalOrderId = JSON_UNQUOTE(JSON_EXTRACT(e.summaryJson, '\$.orderId')) WHERE e.environment = 'sandbox' AND e.kind = 'riders' AND e.receivedAt > NOW() - INTERVAL 3 DAY GROUP BY 1, 2, 3, 4 ORDER BY 6"
  # Both event shapes: order at the top, or under body.
  local ord="COALESCE(JSON_EXTRACT(e.payload, '\$.body.order'), JSON_EXTRACT(e.payload, '\$.order'))"
  local joined="channelinboundevent e JOIN deliverooorder d ON d.connectionId = e.connectionId AND d.externalOrderId = JSON_UNQUOTE(JSON_EXTRACT($ord, '\$.id')) WHERE d.id IN $ids"
  _deliveroo_q "webhook items [display at type shape status updatedAtMs total afterChange archived itemFieldNames items(id8:amends8:code x quantity @unit/unitTotal/total)]:" \
    "SELECT d.displayId, DATE_FORMAT(e.receivedAt, '%m-%d %H:%i:%s'), IFNULL(JSON_UNQUOTE(JSON_EXTRACT(e.payload, '\$.event')), '-'), IF(JSON_EXTRACT(e.payload, '\$.body.order') IS NULL, 'order', 'body.order'), IFNULL(JSON_UNQUOTE(JSON_EXTRACT($ord, '\$.status')), '-'), IFNULL(JSON_EXTRACT($ord, '\$.updated_at_epoch_ms'), '-'), IFNULL(JSON_EXTRACT($ord, '\$.total_price.fractional'), '-'), IFNULL(JSON_EXTRACT($ord, '\$.total_after_substitutions.fractional'), '-'), IFNULL(JSON_LENGTH($ord, '\$.archived_items'), '-'), IFNULL(REPLACE(JSON_KEYS($ord, '\$.items[0]'), ' ', ''), '-'), IFNULL((SELECT GROUP_CONCAT(CONCAT(IFNULL(LEFT(j.i, 8), 'NOID'), ':', IFNULL(LEFT(j.a, 8), '-'), ':', IFNULL(j.x, '-'), 'x', IFNULL(j.q, '-'), '@', IFNULL(j.u, '-'), '/', IFNULL(j.ut, '-'), '/', IFNULL(j.t, '-'))) FROM JSON_TABLE($ord, '\$.items[*]' COLUMNS (i VARCHAR(64) PATH '\$.id', a VARCHAR(64) PATH '\$.amends.id', x VARCHAR(64) PATH '\$.pos_item_id', q INT PATH '\$.quantity', u INT PATH '\$.unit_price.fractional', ut INT PATH '\$.total_unit_price.fractional', t INT PATH '\$.total_price.fractional')) j), '-') FROM $joined ORDER BY e.id DESC LIMIT 60"
  _deliveroo_q "item changes asked and applied [orderId at action byStaff details]:" \
    "SELECT a.entityId, DATE_FORMAT(a.createdAt, '%m-%d %H:%i:%s'), a.action, a.actorUserId IS NOT NULL, IFNULL(a.metadata, JSON_UNQUOTE(JSON_EXTRACT(a.after, '\$.text'))) FROM auditlog a JOIN channelorder co ON co.orderId = a.entityId AND co.shopId = 1 JOIN deliverooorder d ON d.connectionId = co.connectionId AND d.externalOrderId = co.externalOrderId WHERE a.shopId = 1 AND a.entityType = 'order' AND a.action IN ('order.marketplace_items_changed', 'order.deliveroo_items_changed', 'order.deliveroo_item_substituted') AND d.id IN $ids ORDER BY a.id"
  _deliveroo_q "stock the orders hold [orderId product ingredient quantity]:" \
    "SELECT s.orderId, s.productId, s.ingredientId, s.quantity FROM orderstockconsumption s JOIN channelorder co ON co.orderId = s.orderId AND co.shopId = 1 JOIN deliverooorder d ON d.connectionId = co.connectionId AND d.externalOrderId = co.externalOrderId WHERE s.shopId = 1 AND d.id IN $ids ORDER BY s.orderId"
  _deliveroo_q "stock against its ledger, test shop [outlet ingredient stock ledgerSum movements]:" \
    "SELECT st.outletId, st.ingredientId, st.stockQuantity, (SELECT SUM(m.delta) FROM stockmovement m WHERE m.shopId = 1 AND m.outletId = st.outletId AND m.ingredientId = st.ingredientId), (SELECT COUNT(*) FROM stockmovement m WHERE m.shopId = 1 AND m.outletId = st.outletId AND m.ingredientId = st.ingredientId) FROM outletingredientstock st JOIN outlet o ON o.id = st.outletId AND o.shopId = 1 WHERE EXISTS (SELECT 1 FROM deliverooorder d WHERE d.shopId = 1 AND d.environment = 'sandbox') ORDER BY 1, 2 LIMIT 40"
  _deliveroo_q "sandbox webhook calls [id at address answer reason payloadType secret]:" \
    "SELECT w.id, DATE_FORMAT(w.receivedAt, '%m-%d %H:%i:%s'), w.address, w.statusCode, IFNULL(w.reason, '-'), IFNULL(w.payloadType, '-'), IFNULL(w.secretLabel, '-') FROM deliveroowebhookcall w WHERE w.environment = 'sandbox' ORDER BY w.id DESC LIMIT 50"
  _deliveroo_q "stored webhooks [display type status at orderFieldNames]:" \
    "SELECT d.displayId, IFNULL(JSON_UNQUOTE(JSON_EXTRACT(e.payload, '\$.event')), '-'), e.status, DATE_FORMAT(e.receivedAt, '%m-%d %H:%i:%s'), IFNULL(JSON_KEYS(e.payload, '\$.order'), JSON_KEYS(e.payload, '\$.body.order')) FROM channelinboundevent e JOIN deliverooorder d ON d.connectionId = e.connectionId AND d.externalOrderId = COALESCE(JSON_UNQUOTE(JSON_EXTRACT(e.payload, '\$.order.id')), JSON_UNQUOTE(JSON_EXTRACT(e.payload, '\$.body.order.id'))) WHERE d.id IN $ids ORDER BY e.id DESC LIMIT 40"
  return 0
}
