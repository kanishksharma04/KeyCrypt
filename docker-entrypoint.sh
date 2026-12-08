#!/bin/sh
# Apply pending database migrations, then start the server (or run CMD).
set -eu

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is not set." >&2
  exit 1
fi

if [ "${SKIP_MIGRATIONS:-0}" != "1" ]; then
  echo "Applying database migrations (prisma migrate deploy)..."
  # Prisma 7 reads the URL (DATABASE_URL) and the schema path from the config.
  node /opt/prisma/node_modules/prisma/build/index.js migrate deploy \
    --config /app/prisma.config.ts
fi

exec "$@"
