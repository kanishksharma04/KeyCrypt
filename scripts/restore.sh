#!/usr/bin/env bash
# Restore a KeyCrypt database from a backup made by scripts/backup.sh.
# See docs/self-hosting.md. Stop the app first: docker compose stop app
#
#   scripts/restore.sh backups/keycrypt-20261120T030000Z.sql.gz
#
#   FORCE=1                    restore over a database that already has tables
#                              (drops and recreates its "public" schema first)
#   COMPOSE="docker compose"   how to reach the compose project
#   DATABASE_URL=postgresql://...  restore into this database with a local psql
#                              instead of the compose "db" service
#
# The restore runs in one transaction: if any statement fails, nothing changes.
set -euo pipefail

file=${1:-}
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "Usage: scripts/restore.sh <backup.sql.gz>" >&2
  exit 1
fi
if ! gzip -t "$file" 2>/dev/null || ! gzip -dc "$file" | tail -n 5 | grep -q "PostgreSQL database dump complete"; then
  echo "$file isn't a complete KeyCrypt backup." >&2
  exit 1
fi

psql_run() {
  if [ -n "${DATABASE_URL:-}" ]; then
    psql "$DATABASE_URL" "$@"
  else
    ${COMPOSE:-docker compose} exec -T db psql -U keycrypt -d keycrypt "$@"
  fi
}

tables=$(psql_run -tAc "select count(*) from information_schema.tables where table_schema = 'public'")
if [ "$tables" != "0" ]; then
  if [ "${FORCE:-0}" != "1" ]; then
    echo "The target database already has $tables tables. Run again with FORCE=1 to replace it." >&2
    exit 1
  fi
  echo "Replacing the existing database (FORCE=1)."
fi

{
  if [ "$tables" != "0" ]; then
    echo "SET client_min_messages = warning;"
    echo "DROP SCHEMA public CASCADE;"
    echo "CREATE SCHEMA public;"
  fi
  gzip -dc "$file"
} | psql_run -v ON_ERROR_STOP=1 --single-transaction --quiet >/dev/null

echo "Restored $file. Start the app again: docker compose start app"
