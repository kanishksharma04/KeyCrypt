import { describe, expect, it, vi } from "vitest";
import {
  checkCredentialsSignIn,
  checkHealth,
  cookiesFrom,
  currentDeploymentId,
  madeUpCredentials,
  originOf,
  smokeTest,
} from "../smoke-test.mjs";

// scripts/smoke-test.mjs, run by release.yml after the deploy is verified.

const ORIGIN = "https://vault.example.com";

type Call = { url: string; init: RequestInit };

/** A fake fetch that answers by "METHOD path" and records each call. */
function fakeFetch(routes: Record<string, () => Response>) {
  const calls: Call[] = [];
  const impl = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const key = `${init.method ?? "GET"} ${new URL(url).pathname}`;
    const route = routes[key];
    if (!route) throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    return route();
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });

function csrfResponse() {
  const headers = new Headers({ "content-type": "application/json" });
  headers.append("set-cookie", "__Host-authjs.csrf-token=abc%7Cdef; Path=/; HttpOnly; Secure");
  headers.append("set-cookie", "__Secure-authjs.callback-url=https%3A%2F%2Fvault; Path=/");
  return new Response(JSON.stringify({ csrfToken: "csrf-123" }), { headers });
}

const signInRefused = () =>
  json({ url: `${ORIGIN}/api/auth/signin?error=CredentialsSignin&code=credentials` });

describe("originOf", () => {
  it("keeps only the origin and refuses other schemes", () => {
    expect(originOf("https://vault.example.com/some/path?x=1")).toBe(ORIGIN);
    expect(() => originOf("ftp://vault.example.com")).toThrow();
    expect(() => originOf("not a url")).toThrow();
  });
});

describe("checkHealth", () => {
  it('passes on 200 {"ok": true}', async () => {
    const { impl } = fakeFetch({ "GET /api/health": () => json({ ok: true }) });
    expect(await checkHealth(ORIGIN, impl)).toMatchObject({ ok: true });
  });

  it.each([
    ["a 503", () => json({ ok: false }, { status: 503 })],
    ["a 404", () => new Response("Not found", { status: 404 })],
    ["200 without ok", () => json({ status: "fine" })],
    ["200 that isn't JSON", () => new Response("<html>")],
  ])("fails on %s", async (_, route) => {
    const { impl } = fakeFetch({ "GET /api/health": route });
    expect((await checkHealth(ORIGIN, impl)).ok).toBe(false);
  });

  it("fails without echoing anything when the server can't be reached", async () => {
    const { impl } = fakeFetch({});
    expect(await checkHealth(ORIGIN, impl)).toMatchObject({
      ok: false,
      detail: "request failed (ECONNREFUSED)",
    });
  });
});

describe("checkCredentialsSignIn", () => {
  it("posts the CSRF token and cookie with X-Auth-Return-Redirect and expects CredentialsSignin", async () => {
    const { impl, calls } = fakeFetch({
      "GET /api/auth/csrf": csrfResponse,
      "POST /api/auth/callback/credentials": signInRefused,
    });
    expect(await checkCredentialsSignIn(ORIGIN, impl)).toMatchObject({ ok: true });

    const post = calls[1]!;
    expect(post.url).toBe(`${ORIGIN}/api/auth/callback/credentials`);
    const headers = post.init.headers as Record<string, string>;
    expect(headers["X-Auth-Return-Redirect"]).toBe("1");
    expect(headers.Cookie).toBe(
      "__Host-authjs.csrf-token=abc%7Cdef; __Secure-authjs.callback-url=https%3A%2F%2Fvault"
    );
    const form = new URLSearchParams(String(post.init.body));
    expect(form.get("csrfToken")).toBe("csrf-123");
    expect(form.get("email")).toMatch(/^smoke-test\+[0-9a-f-]{36}@example\.com$/);
    expect(form.get("password")?.length).toBeGreaterThanOrEqual(24);
  });

  it.each([
    ["a sign-in that succeeds", () => json({ url: `${ORIGIN}/vault/dashboard` })],
    ["another error code", () => json({ url: `${ORIGIN}/auth/error?error=Configuration` })],
    ["a server error", () => new Response("boom", { status: 500 })],
    ["a redirect", () => new Response(null, { status: 302, headers: { location: "/x" } })],
  ])("fails on %s", async (_, route) => {
    const { impl } = fakeFetch({
      "GET /api/auth/csrf": csrfResponse,
      "POST /api/auth/callback/credentials": route,
    });
    expect((await checkCredentialsSignIn(ORIGIN, impl)).ok).toBe(false);
  });

  it("fails when there is no CSRF token", async () => {
    const { impl } = fakeFetch({ "GET /api/auth/csrf": () => json({}) });
    expect(await checkCredentialsSignIn(ORIGIN, impl)).toMatchObject({
      ok: false,
      detail: "CSRF: no token in the answer",
    });
  });
});

describe("madeUpCredentials and cookiesFrom", () => {
  it("never repeats an address", () => {
    expect(madeUpCredentials().email).not.toBe(madeUpCredentials().email);
  });

  it("is empty without Set-Cookie", () => {
    expect(cookiesFrom(new Response("x"))).toBe("");
  });
});

describe("smokeTest", () => {
  const noSleep = () => Promise.resolve();

  it("passes when both checks pass", async () => {
    const { impl } = fakeFetch({
      "GET /api/health": () => json({ ok: true }),
      "GET /api/auth/csrf": csrfResponse,
      "POST /api/auth/callback/credentials": signInRefused,
    });
    const result = await smokeTest(ORIGIN, { fetchImpl: impl, sleep: noSleep });
    expect(result.ok).toBe(true);
    expect(result.results.map((r) => r.name)).toEqual([
      "GET /api/health",
      "credentials sign-in with a made-up address",
    ]);
  });

  it("fails if either check fails, after retrying it", async () => {
    let healthCalls = 0;
    const { impl } = fakeFetch({
      "GET /api/health": () => {
        healthCalls++;
        return json({ ok: false }, { status: 503 });
      },
      "GET /api/auth/csrf": csrfResponse,
      "POST /api/auth/callback/credentials": signInRefused,
    });
    const sleep = vi.fn(noSleep);
    const result = await smokeTest(ORIGIN, { fetchImpl: impl, sleep, attempts: 3 });
    expect(result.ok).toBe(false);
    expect(healthCalls).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("recovers when a retry passes", async () => {
    let healthCalls = 0;
    const { impl } = fakeFetch({
      "GET /api/health": () =>
        ++healthCalls === 1 ? json({ ok: false }, { status: 503 }) : json({ ok: true }),
    });
    const result = await smokeTest(ORIGIN, { only: "health", fetchImpl: impl, sleep: noSleep });
    expect(result.ok).toBe(true);
  });

  it("can run only the sign-in half", async () => {
    const { impl, calls } = fakeFetch({
      "GET /api/auth/csrf": csrfResponse,
      "POST /api/auth/callback/credentials": signInRefused,
    });
    expect((await smokeTest(ORIGIN, { only: "signin", fetchImpl: impl })).ok).toBe(true);
    expect(calls.some((c) => c.url.endsWith("/api/health"))).toBe(false);
  });
});

describe("currentDeploymentId", () => {
  it("asks the Vercel API which deployment the production host serves", async () => {
    const impl = vi.fn(async () =>
      json({ id: "dpl_abc123", target: "production" })
    ) as unknown as typeof fetch;
    await expect(
      currentDeploymentId(`${ORIGIN}/x`, { token: "tok", teamId: "team_1", fetchImpl: impl })
    ).resolves.toBe("dpl_abc123");
    const [url, init] = (impl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe("https://api.vercel.com/v13/deployments/vault.example.com?teamId=team_1");
    expect((init as RequestInit).headers).toEqual({ Authorization: "Bearer tok" });
  });

  it.each([
    ["an API error", () => json({ error: {} }, { status: 403 })],
    ["no id", () => json({ target: "production" })],
    ["a preview deployment", () => json({ id: "dpl_abc", target: null })],
  ])("throws on %s", async (_, answer) => {
    const impl = vi.fn(async () => answer()) as unknown as typeof fetch;
    await expect(currentDeploymentId(ORIGIN, { token: "t", fetchImpl: impl })).rejects.toThrow();
  });
});
