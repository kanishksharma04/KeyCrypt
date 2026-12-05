// Where rate-limit counters live, and whether that holds across instances.
// Pure and import-free so that src/instrumentation.ts and the config health
// check (src/lib/config-health.ts) can use it. Names only, never values.

type Env = Record<string, string | undefined>;

/** Both Upstash settings are set (non-blank): counters are shared by every instance. */
export function hasSharedRateLimitStore(env: Env = process.env): boolean {
  return !!env.UPSTASH_REDIS_REST_URL?.trim() && !!env.UPSTASH_REDIS_REST_TOKEN?.trim();
}

/** Vercel sets VERCEL=1 in its builds and functions. */
export function isServerless(env: Env = process.env): boolean {
  return env.VERCEL === "1";
}

/**
 * The one start-up warning for a serverless deployment without Upstash, or null.
 * Each Vercel function instance has its own memory, so in-memory counters
 * aren't shared: an attacker spread over instances gets a fresh limit on each.
 */
export function rateLimitStoreWarning(env: Env = process.env): string | null {
  if (!isServerless(env) || hasSharedRateLimitStore(env)) return null;
  return (
    "[rate-limit] Running on Vercel without UPSTASH_REDIS_REST_URL and " +
    "UPSTASH_REDIS_REST_TOKEN: each serverless instance keeps its own in-memory " +
    "counters, so rate limits are per instance and not shared."
  );
}
