import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

// Prisma 7 talks to Postgres through the node-postgres driver adapter (no native
// query engine). DATABASE_URL is the app's connection (a Neon pooler URL works);
// migrations use the direct URL through prisma.config.ts instead.
//
// node-postgres has no connection timeout by default; Prisma 6 gave up after 5
// seconds, so keep that rather than letting a request hang on a dead database.
function createClient(): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5_000,
  });
  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
}

// Singleton pattern prevents exhausting the connection pool during
// Next.js hot reloads in development (each reload would open a new client).
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const db = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
