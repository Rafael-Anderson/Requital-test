#!/usr/bin/env bash
# Starts a throwaway local stack in a fresh cloud container: MySQL, the CI database user,
# backend/.env from .env.ci, migrations. Fixture data only.
#   tools/local-stack.sh db        MySQL + migrations
#   tools/local-stack.sh up <dir>  backend (built), admin and storefront dev servers, logs in <dir>
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
case "${1:-}" in
db)
  mkdir -p /var/run/mysqld && chown mysql:mysql /var/run/mysqld
  if ! mysqladmin ping --silent 2>/dev/null; then
    (setsid mysqld_safe --innodb-flush-log-at-trx-commit=2 --skip-log-bin --innodb-buffer-pool-size=1G --max-connections=400 >/dev/null 2>&1 &)
    for _ in $(seq 1 40); do mysqladmin ping --silent 2>/dev/null && break; sleep 1; done
  fi
  mysql -uroot -e "CREATE DATABASE IF NOT EXISTS shop_manager; CREATE USER IF NOT EXISTS 'shop_app'@'%' IDENTIFIED BY 'shop_app_pw'; CREATE USER IF NOT EXISTS 'shop_app'@'localhost' IDENTIFIED BY 'shop_app_pw'; GRANT ALL ON *.* TO 'shop_app'@'%'; GRANT ALL ON *.* TO 'shop_app'@'localhost';"
  [ -f "$root/backend/.env" ] || cp "$root/backend/.env.ci" "$root/backend/.env"
  cd "$root/backend" && npm run -s db:migrate | tail -3
  ;;
up)
  logs="${2:?log dir}"; mkdir -p "$logs"
  cd "$root/backend"; PORT=3000 TRUST_PROXY=loopback PASSWORD_BREACH_CHECK=off ADMIN_ORIGINS=http://localhost:3001,http://localhost:3002 setsid node dist/main > "$logs/be.log" 2>&1 &
  for _ in $(seq 1 60); do curl -s -o /dev/null localhost:3000 && break; sleep 1; done
  cd "$root/admin"; NEXT_PUBLIC_API_URL=http://localhost:3000 NEXT_PUBLIC_STOREFRONT_URL=http://localhost:3002 setsid npx next dev -p 3001 > "$logs/ad.log" 2>&1 &
  cd "$root/storefront"; NEXT_PUBLIC_API_URL=http://localhost:3000 NEXT_PUBLIC_SITE_URL=http://localhost:3002 setsid npx next dev -p 3002 > "$logs/sf.log" 2>&1 &
  ;;
*) echo "usage: $0 db | up <log dir>"; exit 1 ;;
esac
