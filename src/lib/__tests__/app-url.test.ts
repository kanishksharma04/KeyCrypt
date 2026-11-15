import { afterEach, describe, expect, it, vi } from "vitest";

// The public URL is read at start-up (from the validated env), not inlined at
// build time, so one build or Docker image works at any address.

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function appUrlWith(value: string | undefined) {
  vi.stubEnv("DATABASE_URL", "postgresql://u:p@localhost:5432/db");
  vi.stubEnv("AUTH_SECRET", "a".repeat(32));
  vi.stubEnv("NEXT_PUBLIC_APP_URL", value);
  vi.resetModules(); // env is parsed once per process start, i.e. once per module load
  const { appUrl } = await import("../app-url");
  return appUrl();
}

describe("appUrl", () => {
  it("is the NEXT_PUBLIC_APP_URL the server starts with", async () => {
    expect(await appUrlWith("https://vault.example")).toBe("https://vault.example");
    expect(await appUrlWith("https://other.example")).toBe("https://other.example");
  });

  it("falls back to localhost when unset or empty", async () => {
    expect(await appUrlWith(undefined)).toBe("http://localhost:3000");
    expect(await appUrlWith("")).toBe("http://localhost:3000");
  });
});
