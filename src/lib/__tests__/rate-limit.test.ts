import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const upstashLimit = vi.fn();

// The Upstash path is exercised with a fake limiter; no network is used.
vi.mock("@upstash/ratelimit", () => {
  class Ratelimit {
    static slidingWindow = vi.fn(() => "sliding-window");
    limit = upstashLimit;
  }
  return { Ratelimit };
});
vi.mock("@upstash/redis", () => ({ Redis: class {} }));

import {
  isRateLimited,
  MEMORY_STORE_MAX_KEYS,
  MEMORY_SWEEP_INTERVAL_MS,
  memoryStoreStateForTests,
  rateLimiters,
  resetRateLimitStateForTests,
} from "../rate-limit";

beforeEach(() => {
  resetRateLimitStateForTests();
  upstashLimit.mockReset();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
  vi.stubEnv("E2E", "");
  vi.stubEnv("E2E_DISABLE_RATE_LIMIT", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("in-memory fallback (no Upstash env)", () => {
  it("allows up to the limit, then blocks", async () => {
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await isRateLimited("k", 3, 60_000));
    expect(results).toEqual([false, false, false, true]);
    expect(upstashLimit).not.toHaveBeenCalled();
  });

  it("tracks keys independently", async () => {
    for (let i = 0; i < 3; i++) await isRateLimited("a", 3, 60_000);
    expect(await isRateLimited("a", 3, 60_000)).toBe(true);
    expect(await isRateLimited("b", 3, 60_000)).toBe(false);
  });

  it("resets after the window passes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-28T12:00:00Z"));
    for (let i = 0; i < 3; i++) await isRateLimited("k", 2, 60_000);
    expect(await isRateLimited("k", 2, 60_000)).toBe(true);

    vi.setSystemTime(new Date("2026-10-28T12:01:00Z"));
    expect(await isRateLimited("k", 2, 60_000)).toBe(false);
  });

  it("is bypassed in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    for (let i = 0; i < 10; i++) expect(await isRateLimited("k", 1, 60_000)).toBe(false);
  });

  it("warns once in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await isRateLimited("k", 5, 60_000);
    await isRateLimited("k", 5, 60_000);
    await rateLimiters.signUp("203.0.113.7");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("does not warn outside production", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await isRateLimited("k", 5, 60_000);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("in-memory store stays bounded", () => {
  const T0 = new Date("2026-11-20T12:00:00Z").getTime();

  it("sweeps expired records at most once a minute, during calls", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    for (let i = 0; i < 100; i++) await isRateLimited(`short:${i}`, 5, 10_000);
    await isRateLimited("long", 5, 60 * 60_000);
    expect(memoryStoreStateForTests().size).toBe(101);

    // Expired, but less than a minute since the last sweep: still held.
    vi.setSystemTime(T0 + 30_000);
    await isRateLimited("probe-1", 5, 60 * 60_000);
    expect(memoryStoreStateForTests().size).toBe(102);

    // A minute on, the next call sweeps every expired record and keeps the live ones.
    vi.setSystemTime(T0 + MEMORY_SWEEP_INTERVAL_MS);
    await isRateLimited("probe-2", 5, 60 * 60_000);
    expect(memoryStoreStateForTests().size).toBe(3);
    expect(memoryStoreStateForTests("long").has).toBe(true);
    expect(memoryStoreStateForTests("short:0").has).toBe(false);
  });

  it("never holds more than MEMORY_STORE_MAX_KEYS keys under a flood of unique keys", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    for (let i = 0; i < MEMORY_STORE_MAX_KEYS + 500; i++) {
      await isRateLimited(`flood:${i}`, 5, 60 * 60_000);
    }
    expect(memoryStoreStateForTests().size).toBe(MEMORY_STORE_MAX_KEYS);
    // The least recently used keys went first.
    expect(memoryStoreStateForTests("flood:0").has).toBe(false);
    expect(memoryStoreStateForTests(`flood:${MEMORY_STORE_MAX_KEYS + 499}`).has).toBe(true);
  });

  it("drops expired records before live ones when full", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    await isRateLimited("live-first", 5, 60 * 60_000);
    for (let i = 0; i < MEMORY_STORE_MAX_KEYS - 1; i++) {
      await isRateLimited(`short:${i}`, 5, 1_000);
    }
    // Within a minute, so no periodic sweep; the store is full of mostly expired records.
    vi.setSystemTime(T0 + 5_000);
    await isRateLimited("newcomer", 5, 60 * 60_000);
    expect(memoryStoreStateForTests("live-first").has).toBe(true);
    expect(memoryStoreStateForTests("newcomer").has).toBe(true);
    expect(memoryStoreStateForTests().size).toBe(2);
  });

  it("keeps a key that is still being used when a flood fills the store", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    // An attacker's own per-IP key, blocked, then a flood of unique email keys
    // (each attempt also touches the IP key). The IP key must survive, so the
    // flood can't be used to reset its own limit.
    for (let i = 0; i < 6; i++) await isRateLimited("signin:attacker", 5, 15 * 60_000);
    for (let i = 0; i < MEMORY_STORE_MAX_KEYS + 10; i++) {
      await isRateLimited(`signin-email:${i}@x`, 10, 60 * 60_000);
      if (i % 1000 === 0) await isRateLimited("signin:attacker", 5, 15 * 60_000);
    }
    expect(memoryStoreStateForTests("signin:attacker").has).toBe(true);
    expect(await isRateLimited("signin:attacker", 5, 15 * 60_000)).toBe(true);
  });

  it("limits exactly as before for keys in the store", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    for (let i = 0; i < 1_000; i++) await isRateLimited(`other:${i}`, 5, 60_000);
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await isRateLimited("k", 5, 60_000));
    expect(results).toEqual([false, false, false, false, false, true]);
  });
});

describe("E2E bypass", () => {
  async function blockedAfterTwo() {
    await isRateLimited("k", 1, 60_000);
    return isRateLimited("k", 1, 60_000);
  }

  it("is honoured only when E2E=1 and E2E_DISABLE_RATE_LIMIT=1 are both set", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("E2E", "1");
    vi.stubEnv("E2E_DISABLE_RATE_LIMIT", "1");
    expect(await blockedAfterTwo()).toBe(false);
  });

  it("is ignored with only E2E_DISABLE_RATE_LIMIT set", async () => {
    vi.stubEnv("E2E_DISABLE_RATE_LIMIT", "1");
    expect(await blockedAfterTwo()).toBe(true);
  });

  it("is ignored with only E2E set", async () => {
    vi.stubEnv("E2E", "1");
    expect(await blockedAfterTwo()).toBe(true);
  });

  it("is ignored for values other than 1", async () => {
    vi.stubEnv("E2E", "true");
    vi.stubEnv("E2E_DISABLE_RATE_LIMIT", "true");
    expect(await blockedAfterTwo()).toBe(true);
  });
});

describe("named limiters", () => {
  it("per-IP sign-in allows 5 attempts per window", async () => {
    for (let i = 0; i < 5; i++) expect(await rateLimiters.signIn("203.0.113.7")).toBe(false);
    expect(await rateLimiters.signIn("203.0.113.7")).toBe(true);
  });

  it("per-email sign-in allows 100 attempts per hour across IPs, case-insensitively", async () => {
    for (let i = 0; i < 100; i++) {
      expect(
        await rateLimiters.signInEmail(i % 2 ? "Alice@Example.com" : "alice@example.com")
      ).toBe(false);
    }
    expect(await rateLimiters.signInEmail(" ALICE@example.com ")).toBe(true);
    // A different account is unaffected, and so is the per-IP bucket.
    expect(await rateLimiters.signInEmail("bob@example.com")).toBe(false);
    expect(await rateLimiters.signIn("alice@example.com")).toBe(false);
  });

  it("per-email-and-IP sign-in allows 10 attempts per 15 minutes, separately for each IP", async () => {
    for (let i = 0; i < 10; i++) {
      expect(await rateLimiters.signInEmailIp("Alice@Example.com", "203.0.113.1")).toBe(false);
    }
    expect(await rateLimiters.signInEmailIp("alice@example.com", "203.0.113.1")).toBe(true);
    // The same account from another IP, and another account from this IP, are unaffected.
    expect(await rateLimiters.signInEmailIp("alice@example.com", "198.51.100.7")).toBe(false);
    expect(await rateLimiters.signInEmailIp("bob@example.com", "203.0.113.1")).toBe(false);
  });
});

describe("Upstash store", () => {
  beforeEach(() => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
  });

  it("uses the shared limiter when both env vars are set", async () => {
    upstashLimit.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false });
    expect(await isRateLimited("k", 3, 60_000)).toBe(false);
    expect(await isRateLimited("k", 3, 60_000)).toBe(true);
    expect(upstashLimit).toHaveBeenCalledWith("k");
  });

  it("falls back to memory if Upstash throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    upstashLimit.mockRejectedValue(new Error("network down"));
    const results = [];
    for (let i = 0; i < 3; i++) results.push(await isRateLimited("k", 2, 60_000));
    expect(results).toEqual([false, false, true]);
  });
});

describe("fallback warning", () => {
  const fallbackWarnings = (warn: { mock: { calls: unknown[][] } }) =>
    warn.mock.calls.filter((args) => String(args[0]).startsWith("[rate-limit]"));

  it("warns once on first use on a production server off Vercel", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await isRateLimited("warn-test-a", 5, 60_000);
    await isRateLimited("warn-test-b", 5, 60_000);
    expect(fallbackWarnings(warn)).toHaveLength(1);
  });

  it("leaves the warning to start-up on Vercel", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await isRateLimited("warn-test-c", 5, 60_000);
    expect(fallbackWarnings(warn)).toHaveLength(0);
  });
});
