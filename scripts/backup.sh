#!/usr/bin/env bash
# Back up a self-hosted KeyCrypt database: a gzipped, timestamped pg_dump,
# keeping the newest KEEP backups. See docs/self-hosting.md.
#
#   scripts/backup.sh [backup-dir]          # default: ./backups
#
#   KEEP=14                    how many backups to keep (default 14)
#   COMPOSE="docker compose"   how to reach the compose project, e.g.
#                              COMPOSE="docker compose -f /srv/keycrypt/docker-compose.yml"
#   DATABASE_URL=postgresql://...  dump this database with a local pg_dump instead of
#                              the compose "db" service
#
# A backup holds ciphertext, password hashes, wrapped keys and account metadata
# (emails, IPs in the activity log). It can't decrypt vaults, but keep it private.
set -euo pipefail

dir=${1:-./backups}
keep=${KEEP:-14}
case "$keep" in
  '' | *[!0-9]* | 0) echo "KEEP must be a positive number." >&2; exit 1 ;;
esac

umask 077
mkdir -p "$dir"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
out="$dir/keycrypt-$stamp.sql.gz"
tmp="$out.partial"
trap 'rm -f "$tmp"' EXIT

if [ -n "${DATABASE_URL:-}" ]; then
  pg_dump --no-owner --no-privileges "$DATABASE_URL"
else
  ${COMPOSE:-docker compose} exec -T db pg_dump -U keycrypt --no-owner --no-privileges keycrypt
fi | gzip -9 >"$tmp"

# A complete plain-format dump ends with this line; anything else means it was cut short.
if ! gzip -dc "$tmp" | tail -n 5 | grep -q "PostgreSQL database dump complete"; then
  echo "The dump looks incomplete; no backup was written." >&2
  exit 1
fi
mv "$tmp" "$out"
echo "Wrote $out ($(wc -c <"$out" | tr -d ' ') bytes)"

# Keep the newest $keep backups (the timestamps sort in date order).
old=$(ls -1 "$dir"/keycrypt-*.sql.gz 2>/dev/null | sort -r | tail -n +"$((keep + 1))")
if [ -n "$old" ]; then
  echo "$old" | while IFS= read -r file; do
    rm -f -- "$file"
    echo "Removed old backup $file"
  done
fi
