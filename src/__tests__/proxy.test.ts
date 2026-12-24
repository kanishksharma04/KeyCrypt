import { beforeAll, describe, expect, it, vi } from "vitest";
import { config } from "../proxy";
import { NextRequest } from "next/server";

// Drive the real proxy with whatever Auth.js would have put on req.auth. The
// mocked NextAuth returns an `auth` wrapper that just hands the request through.
vi.mock("next-auth", () => ({
  default: () => ({ auth: (handler: unknown) => handler }),
}));

type ProxyHandler = (req: NextRequest & { auth: unknown }) => Response;
let proxy: ProxyHandler;

beforeAll(async () => {
  proxy = (await import("../proxy")).proxy as unknown as ProxyHandler;
});

// What Auth.js v5 puts on req.auth when its configuration is broken (GHSA-8fpg-xm3f-6cx3).
const CONFIG_ERROR = {
  message:
    "There was a problem with the server configuration. Check the server logs for more information.",
};
const SESSION = { user: { id: "user_123" }, expires: "2099-01-01T00:00:00.000Z" };

function request(path: string, auth: unknown) {
  return Object.assign(new NextRequest(`http://localhost:3000${path}`), { auth });
}

describe("proxy", () => {
  it("sends a visitor with Auth.js's configuration-error object to sign in", () => {
    const res = proxy(request("/vault/dashboard", CONFIG_ERROR));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/auth/signin?callbackUrl=%2Fvault%2Fdashboard"
    );
  });

  it("sends a session without a user id to sign in", () => {
    const res = proxy(request("/vault", { expires: SESSION.expires }));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/auth/signin");
  });

  it("sends a signed-out visitor to sign in", () => {
    const res = proxy(request("/vault/settings", null));
    expect(res.status).toBe(307);
  });

  it("lets a visitor with the error object open the sign-in page (treated as signed out)", () => {
    const res = proxy(request("/auth/signin", CONFIG_ERROR));
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-security-policy")).toContain("script-src");
  });

  it("lets a real session into the vault and keeps it away from sign-in", () => {
    const vault = proxy(request("/vault/dashboard", SESSION));
    expect(vault.headers.get("location")).toBeNull();
    expect(vault.headers.get("content-security-policy")).toContain("nonce-");

    const signin = proxy(request("/auth/signin", SESSION));
    expect(signin.status).toBe(307);
    expect(signin.headers.get("location")).toBe("http://localhost:3000/vault/dashboard");
  });
});

describe("proxy matcher", () => {
  // Next.js matchers are path-to-regexp patterns; this one is a plain regex group.
  const matcher = new RegExp(`^${config.matcher[0]}$`);

  it("skips the public health check and the Auth.js routes", () => {
    expect(matcher.test("/api/health")).toBe(false);
    expect(matcher.test("/api/auth/csrf")).toBe(false);
  });

  it("still runs for pages and other API routes", () => {
    for (const path of [
      "/",
      "/vault/dashboard",
      "/admin",
      "/api/ext/vault",
      "/api/cron/prune-audit",
    ]) {
      expect(matcher.test(path), path).toBe(true);
    }
  });
});
