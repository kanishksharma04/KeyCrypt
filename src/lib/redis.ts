import { Redis } from "@upstash/redis";

// Shared Upstash Redis client (REST, so it works in serverless and edge runtimes).
//
// Upstash is optional: without UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN
// getRedis() returns null and callers fall back to something local (see rate-limit.ts).
// Never store secrets, keys or decrypted vault data here.

let client: Redis | null | undefined; // undefined = not resolved yet

/** The shared client, or null when Upstash is not configured. Created on first use. */
export function getRedis(): Redis | null {
  if (client !== undefined) return client;

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  client = url && token ? new Redis({ url, token }) : null;
  return client;
}

/** Test-only: forget the cached client so the next getRedis() re-reads the env. */
export function resetRedisForTests(): void {
  client = undefined;
}
