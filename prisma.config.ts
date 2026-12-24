import type { PrismaConfig } from "prisma";

// Prisma CLI settings (Prisma 7): `prisma generate`, `migrate deploy`, `migrate
// status` and the other commands read the database URL from here, no longer from
// schema.prisma. The app itself connects through src/lib/db.ts.
//
// - DATABASE_URL from the environment. A local `.env` fills it in when it isn't
//   set (Prisma 7 no longer loads .env itself); a variable that is already set
//   always wins, so the release workflow, scripts/vercel-build.mjs and the
//   integration tests keep pointing the CLI where they mean to.
// - Migrations need a direct connection, not a PgBouncer pooler: callers pass
//   the direct URL as DATABASE_URL (scripts/vercel-build.mjs derives it).
// - No runtime imports, so the Docker image can use this file with only the
//   `prisma` package installed (Dockerfile, docker-entrypoint.sh).

if (!process.env.DATABASE_URL) {
  try {
    process.loadEnvFile(".env");
  } catch {
    // No .env: fine for `prisma generate`, which needs no database.
  }
}

export default {
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env.DATABASE_URL ?? "" },
} satisfies PrismaConfig;
