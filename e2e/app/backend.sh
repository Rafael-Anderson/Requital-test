#!/usr/bin/env bash
# The backend for the phone test: stop it, or start it (again) with extra settings.
#   bash e2e/app/backend.sh start [NAME=value ...]     bash e2e/app/backend.sh stop
set -euo pipefail
cd "$(dirname "$0")/../../backend"
pid=/tmp/requital-app-backend.pid
[ -f "$pid" ] && kill "$(cat "$pid")" 2>/dev/null && sleep 2 || true
rm -f "$pid"
[ "$1" = stop ] && exit 0
shift
env ADMIN_ORIGINS="http://127.0.0.1:3001,http://localhost:3001" PASSWORD_BREACH_CHECK=off TRUST_PROXY=loopback "$@" \
  nohup node dist/main.js >> /tmp/backend.log 2>&1 < /dev/null &
echo $! > "$pid"
for _ in $(seq 1 60); do curl -sf -o /dev/null http://localhost:3000/health && exit 0; sleep 1; done
echo "the backend did not start"; tail -40 /tmp/backend.log; exit 1
