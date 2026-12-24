import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasSharedRateLimitStore, isServerless, rateLimitStoreWarning } from "../rate-limit-store";
import { configHealth } from "../config-health";

const UPSTASH = {
  UPSTASH_REDIS_REST_URL: "https://eu1-example.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "upstash-token-secret-value",
};

describe("rate-limit store", () => {
  it("is shared only when both Upstash settings are set", () => {
    expect(hasSharedRateLimitStore(UPSTASH)).toBe(true);
    expect(
      hasSharedRateLimitStore({ UPSTASH_REDIS_REST_URL: UPSTASH.UPSTASH_REDIS_REST_URL })
    ).toBe(false);
    expect(hasSharedRateLimitStore({ ...UPSTASH, UPSTASH_REDIS_REST_TOKEN: "  " })).toBe(false);
    expect(hasSharedRateLimitStore({})).toBe(false);
  });

  it("detects Vercel from VERCEL=1", () => {
    expect(isServerless({ VERCEL: "1" })).toBe(true);
    expect(isServerless({})).toBe(false);
    expect(isServerless({ VERCEL: "" })).toBe(false);
  });

  it("warns on Vercel without Upstash, by name only", () => {
    const warning = rateLimitStoreWarning({ VERCEL: "1", NODE_ENV: "production" });
    expect(warning).toContain("per instance");
    expect(warning).toContain("UPSTASH_REDIS_REST_URL");
    expect(warning).toContain("UPSTASH_REDIS_REST_TOKEN");
  });

  it("doesn't warn on Vercel with Upstash, or off Vercel", () => {
    expect(rateLimitStoreWarning({ VERCEL: "1", ...UPSTASH })).toBeNull();
    expect(rateLimitStoreWarning({ NODE_ENV: "production" })).toBeNull();
  });

  it("warns when only one Upstash setting is present on Vercel, without its value", () => {
    const warning = rateLimitStoreWarning({
      VERCEL: "1",
      UPSTASH_REDIS_REST_URL: UPSTASH.UPSTASH_REDIS_REST_URL,
    });
    expect(warning).not.toBeNull();
    expect(warning).not.toContain(UPSTASH.UPSTASH_REDIS_REST_URL);
  });
});

describe("configuration health: shared rate limits", () => {
  const check = (env: Record<string, string>) =>
    configHealth(env).find((c) => c.name === "Shared rate limits (Upstash Redis)");

  it("warns on Vercel that limits are per instance", () => {
    const c = check({ NODE_ENV: "production", VERCEL: "1" });
    expect(c?.state).toBe("warn");
    expect(c?.detail).toContain("per instance");
    expect(c?.detail).toContain("Vercel");
  });

  it("is ok with Upstash and never shows its values", () => {
    const c = check({ NODE_ENV: "production", VERCEL: "1", ...UPSTASH });
    expect(c?.state).toBe("ok");
    expect(JSON.stringify(c)).not.toContain("upstash-token-secret-value");
    expect(JSON.stringify(c)).not.toContain("eu1-example");
  });

  it("explains the single-container case off Vercel", () => {
    expect(check({ NODE_ENV: "production" })?.detail).toContain("one container");
    expect(check({ NODE_ENV: "development" })?.state).toBe("off");
  });
});

describe("start-up warning (src/instrumentation.ts)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const rateLimitWarnings = (warn: { mock: { calls: unknown[][] } }) =>
    warn.mock.calls.filter((args) => String(args[0]).startsWith("[rate-limit]"));

  it("logs exactly one warning on Vercel without Upstash", async () => {
    vi.stubEnv("VERCEL", "1");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { register } = await import("../../instrumentation");
    await register();
    expect(rateLimitWarnings(warn)).toHaveLength(1);
  });

  it("logs nothing about rate limits with Upstash, and never its values", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", UPSTASH.UPSTASH_REDIS_REST_URL);
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", UPSTASH.UPSTASH_REDIS_REST_TOKEN);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { register } = await import("../../instrumentation");
    await register();
    expect(rateLimitWarnings(warn)).toHaveLength(0);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(UPSTASH.UPSTASH_REDIS_REST_TOKEN);
  });

  it("logs nothing about rate limits off Vercel", async () => {
    vi.stubEnv("VERCEL", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { register } = await import("../../instrumentation");
    await register();
    expect(rateLimitWarnings(warn)).toHaveLength(0);
  });
});
