import { Ratelimit } from "@upstash/ratelimit";
import type { Redis } from "@upstash/redis";

import { getRedis, resetRedisForTests } from "./redis";
import { isServerless } from "./rate-limit-store";

// Rate limiting with a shared store.
//
// When UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set, counts live in
// Upstash Redis (sliding window), shared by every serverless instance. Otherwise
// counts live in this process's memory (fixed window): fine for local work and a
// single long-running server, but on serverless each instance has its own counts.
// A warning is logged once: at start-up on Vercel (src/instrumentation.ts), else
// on first use in production.

const KEY_PREFIX = "keycrypt:ratelimit";

// ─── In-memory fallback ──────────────────────────────────────────────────────

interface RateLimitRecord {
  count: number;
  resetAt: number;
}

// Bounded: every new IP or email adds a key, so without clean-up a long-running
// server (the default single Docker container) would grow without limit.
//
// - Expired records are swept at most once per MEMORY_SWEEP_INTERVAL_MS, during calls.
// - The map holds at most MEMORY_STORE_MAX_KEYS keys. When it is full, expired
//   records go first, then the least recently used. A Map iterates in insertion
//   order, and every call re-inserts its key, so the first key is the one used
//   longest ago. Least recently used (not oldest) matters: an attacker flooding
//   unique keys keeps touching their own per-IP key, so it is never the one evicted.

/** Most keys the in-memory store keeps. */
export const MEMORY_STORE_MAX_KEYS = 50_000;

/** Sign-in attempts allowed per account email per hour, across all IPs. */
export const SIGN_IN_EMAIL_LIMIT_PER_HOUR = 100;
/** How often, at most, expired records are swept. */
export const MEMORY_SWEEP_INTERVAL_MS = 60_000;

const memoryStore = new Map<string, RateLimitRecord>();
let lastSweepAt = 0;

function sweepExpired(now: number): void {
  for (const [key, record] of memoryStore) {
    if (record.resetAt <= now) memoryStore.delete(key);
  }
  lastSweepAt = now;
}

/** Make room for one more key: drop expired records, then the least recently used. */
function makeRoom(now: number): void {
  if (memoryStore.size < MEMORY_STORE_MAX_KEYS) return;
  sweepExpired(now);
  while (memoryStore.size >= MEMORY_STORE_MAX_KEYS) {
    const leastRecent = memoryStore.keys().next();
    if (leastRecent.done) break;
    memoryStore.delete(leastRecent.value);
  }
}

function isRateLimitedInMemory(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  if (now - lastSweepAt >= MEMORY_SWEEP_INTERVAL_MS) sweepExpired(now);

  const record = memoryStore.get(key);
  // Re-insert on every call so the map stays in least-recently-used order.
  memoryStore.delete(key);

  if (!record || record.resetAt <= now) {
    makeRoom(now);
    memoryStore.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }

  record.count += 1;
  memoryStore.set(key, record);
  return record.count > maxRequests;
}

// ─── Upstash ─────────────────────────────────────────────────────────────────

let warnedAboutFallback = false;
const upstashLimiters = new Map<string, Ratelimit>();

function getRateLimitRedis(): Redis | null {
  const redis = getRedis();

  // On Vercel, src/instrumentation.ts already warned once at start-up.
  if (!redis && process.env.NODE_ENV === "production" && !isServerless() && !warnedAboutFallback) {
    warnedAboutFallback = true;
    console.warn(
      "[rate-limit] UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN not set; using an " +
        "in-memory store. Limits are per instance and reset on restart."
    );
  }
  return redis;
}

function getUpstashLimiter(client: Redis, maxRequests: number, windowMs: number): Ratelimit {
  const id = `${maxRequests}:${windowMs}`;
  let limiter = upstashLimiters.get(id);
  if (!limiter) {
    limiter = new Ratelimit({
      redis: client,
      limiter: Ratelimit.slidingWindow(maxRequests, `${windowMs} ms`),
      prefix: KEY_PREFIX,
    });
    upstashLimiters.set(id, limiter);
  }
  return limiter;
}

// ─── E2E bypass ──────────────────────────────────────────────────────────────

/**
 * End-to-end tests run a production build, where limits are on, and sign in
 * more often than real users. They may switch limits off, but only when BOTH
 * E2E=1 and E2E_DISABLE_RATE_LIMIT=1 are set (playwright.config.ts does this).
 * Never set either in a real deployment.
 */
function isE2ERateLimitBypass(): boolean {
  return process.env.E2E === "1" && process.env.E2E_DISABLE_RATE_LIMIT === "1";
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Resolves to true if `key` has exceeded `maxRequests` within `windowMs`.
 * Call (and await) this before processing any sensitive action.
 */
export async function isRateLimited(
  key: string,
  maxRequests: number,
  windowMs: number
): Promise<boolean> {
  if (process.env.NODE_ENV === "development") return false;
  if (isE2ERateLimitBypass()) return false;

  const client = getRateLimitRedis();
  if (!client) return isRateLimitedInMemory(key, maxRequests, windowMs);

  try {
    const { success } = await getUpstashLimiter(client, maxRequests, windowMs).limit(key);
    return !success;
  } catch (err) {
    // Redis unreachable: degrade to per-instance limiting rather than none.
    console.error("[rate-limit] Upstash request failed; using in-memory fallback", err);
    return isRateLimitedInMemory(key, maxRequests, windowMs);
  }
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** Convenience wrappers with sensible auth defaults */
export const rateLimiters = {
  /** 5 sign-in attempts per IP per 15 minutes */
  signIn: (ip: string) => isRateLimited(`signin:${ip}`, 5, 15 * MINUTE),
  /** 10 sign-in attempts per account email from one IP per 15 minutes */
  signInEmailIp: (email: string, ip: string) =>
    isRateLimited(`signin-email-ip:${email.trim().toLowerCase()}|${ip}`, 10, 15 * MINUTE),
  /**
   * 100 sign-in attempts per account email per hour, across all IPs: stops
   * guessing spread over many addresses. High enough that one IP (5 attempts
   * per 15 minutes, so at most 20 an hour) can't use it to lock the account
   * out; src/lib/authorize-credentials.ts only counts attempts the per-IP
   * limits let through.
   */
  signInEmail: (email: string) =>
    isRateLimited(`signin-email:${email.trim().toLowerCase()}`, SIGN_IN_EMAIL_LIMIT_PER_HOUR, HOUR),
  /** 3 sign-up attempts per IP per hour */
  signUp: (ip: string) => isRateLimited(`signup:${ip}`, 3, HOUR),
  /** 5 account-password confirmations (re-auth) per user per 15 minutes */
  reauth: (userId: string) => isRateLimited(`reauth:${userId}`, 5, 15 * MINUTE),
  /** 5 two-factor code attempts per user per 15 minutes (sign-in, setup, disable) */
  totp: (userId: string) => isRateLimited(`totp:${userId}`, 5, 15 * MINUTE),
  /** 10 passkey sign-in attempts (options + verification) per IP per 15 minutes */
  passkey: (ip: string) => isRateLimited(`passkey:${ip}`, 10, 15 * MINUTE),
  /** 20 share-recipient lookups (email → public key) per user per hour */
  shareLookup: (userId: string) => isRateLimited(`share-lookup:${userId}`, 20, HOUR),
  /** 3 email-change requests per user per hour (each sends two emails) */
  emailChange: (userId: string) => isRateLimited(`email-change:${userId}`, 3, HOUR),
  /** 60 health checks per IP per minute (src/app/api/health/route.ts) */
  health: (ip: string) => isRateLimited(`health:${ip}`, 60, MINUTE),
  /** 5 operator test emails per user per hour (src/server/admin-actions.ts) */
  adminTestEmail: (userId: string) => isRateLimited(`admin-test-email:${userId}`, 5, HOUR),
  /** 3 password reset requests per email per hour */
  passwordReset: (email: string) => isRateLimited(`reset:${email}`, 3, HOUR),
};

/** Test-only: forget cached clients, limiters, counts and the warning flag. */
export function resetRateLimitStateForTests(): void {
  resetRedisForTests();
  warnedAboutFallback = false;
  upstashLimiters.clear();
  memoryStore.clear();
  lastSweepAt = 0;
}

/** Test-only: how many keys the in-memory store holds, and whether it holds `key`. */
export function memoryStoreStateForTests(key?: string): { size: number; has: boolean } {
  return { size: memoryStore.size, has: key !== undefined && memoryStore.has(key) };
}
