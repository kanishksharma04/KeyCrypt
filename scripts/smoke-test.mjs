// @ts-check
// Post-deploy smoke test for production (.github/workflows/release.yml).
//
//   node scripts/smoke-test.mjs check <url> [--only health|signin] [--attempts 3] [--wait 10]
//     1. GET /api/health answers 200 {"ok": true};
//     2. a credentials sign-in with a made-up address is refused with
//        error=CredentialsSignin (CSRF token, then POST
//        /api/auth/callback/credentials with X-Auth-Return-Redirect: 1).
//     Exits 1 if either fails after the given attempts.
//
//   node scripts/smoke-test.mjs current-deployment <url>
//     Prints the id of the deployment the production URL serves now, for
//     `vercel rollback <id>`. Reads VERCEL_TOKEN and VERCEL_ORG_ID from the
//     environment; never prints them.
//
// Node built-ins only (the release job runs it before installing anything
// else). Nothing printed includes a cookie, a token or a response body.

import { randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

/** @typedef {{ name: string, ok: boolean, detail: string }} CheckResult */
/** @typedef {typeof fetch} Fetch */

const TIMEOUT_MS = 15_000;

/** The origin of a production URL, e.g. https://vault.example.com. Throws on anything but http(s). */
export function originOf(/** @type {string} */ url) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("the URL must start with https://");
  }
  return parsed.origin;
}

/** @param {Fetch} fetchImpl @param {string} url @param {RequestInit} [init] */
function request(fetchImpl, url, init = {}) {
  return fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
}

/**
 * GET /api/health must answer 200 with {"ok": true}.
 * @param {string} origin
 * @param {Fetch} fetchImpl
 * @returns {Promise<CheckResult>}
 */
export async function checkHealth(origin, fetchImpl = fetch) {
  const name = "GET /api/health";
  try {
    const res = await request(fetchImpl, `${origin}/api/health`, { cache: "no-store" });
    if (res.status !== 200) return { name, ok: false, detail: `HTTP ${res.status}` };
    const body = /** @type {unknown} */ (await res.json().catch(() => null));
    if (!body || typeof body !== "object" || /** @type {{ok?: unknown}} */ (body).ok !== true) {
      return { name, ok: false, detail: 'answered 200 without {"ok": true}' };
    }
    return { name, ok: true, detail: "200 ok" };
  } catch (error) {
    return { name, ok: false, detail: describeError(error) };
  }
}

/**
 * The `name=value` pairs of a response's Set-Cookie headers, for the next request.
 * @param {Response} res
 */
export function cookiesFrom(res) {
  const headers = /** @type {Headers & { getSetCookie?: () => string[] }} */ (res.headers);
  const all = headers.getSetCookie ? headers.getSetCookie() : [];
  return all
    .map((c) => c.split(";", 1)[0]?.trim() ?? "")
    .filter(Boolean)
    .join("; ");
}

/** A made-up account that can't exist: a random address on example.com and a random password. */
export function madeUpCredentials() {
  return {
    email: `smoke-test+${randomUUID()}@example.com`,
    password: randomBytes(24).toString("base64url"),
  };
}

/**
 * A credentials sign-in with a made-up address must be refused with
 * error=CredentialsSignin. Any other answer (a server error, a redirect to
 * the error page, a different code) fails.
 * @param {string} origin
 * @param {Fetch} fetchImpl
 * @returns {Promise<CheckResult>}
 */
export async function checkCredentialsSignIn(origin, fetchImpl = fetch) {
  const name = "credentials sign-in with a made-up address";
  try {
    const csrfRes = await request(fetchImpl, `${origin}/api/auth/csrf`);
    if (csrfRes.status !== 200) return { name, ok: false, detail: `CSRF: HTTP ${csrfRes.status}` };
    const csrf = /** @type {{csrfToken?: unknown} | null} */ (
      await csrfRes.json().catch(() => null)
    );
    if (typeof csrf?.csrfToken !== "string" || !csrf.csrfToken) {
      return { name, ok: false, detail: "CSRF: no token in the answer" };
    }

    const { email, password } = madeUpCredentials();
    const res = await request(fetchImpl, `${origin}/api/auth/callback/credentials`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Auth-Return-Redirect": "1",
        Cookie: cookiesFrom(csrfRes),
      },
      body: new URLSearchParams({
        csrfToken: csrf.csrfToken,
        email,
        password,
        callbackUrl: `${origin}/vault/dashboard`,
      }).toString(),
    });
    if (res.status !== 200) return { name, ok: false, detail: `sign-in: HTTP ${res.status}` };
    const body = /** @type {{url?: unknown} | null} */ (await res.json().catch(() => null));
    if (typeof body?.url !== "string")
      return { name, ok: false, detail: "sign-in: no URL in the answer" };
    const error = new URL(body.url, origin).searchParams.get("error");
    if (error !== "CredentialsSignin") {
      return {
        name,
        ok: false,
        detail: `sign-in: expected error=CredentialsSignin, got ${error ?? "none"}`,
      };
    }
    return { name, ok: true, detail: "refused with CredentialsSignin" };
  } catch (error) {
    return { name, ok: false, detail: describeError(error) };
  }
}

/** A short reason without echoing a response body. */
function describeError(/** @type {unknown} */ error) {
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") return "timed out";
    const cause = /** @type {{ code?: unknown }} */ (error.cause ?? {}).code;
    return typeof cause === "string" ? `request failed (${cause})` : "request failed";
  }
  return "request failed";
}

/**
 * Runs the checks, retrying each failing one up to `attempts` times.
 * @param {string} url
 * @param {{ only?: "health" | "signin", attempts?: number, waitMs?: number, fetchImpl?: Fetch,
 *   sleep?: (ms: number) => Promise<void>, log?: (line: string) => void }} [options]
 * @returns {Promise<{ ok: boolean, results: CheckResult[] }>}
 */
export async function smokeTest(url, options = {}) {
  const {
    only,
    attempts = 3,
    waitMs = 10_000,
    fetchImpl = fetch,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log = () => {},
  } = options;
  const origin = originOf(url);
  /** @type {Array<() => Promise<CheckResult>>} */
  const checks = [];
  if (only !== "signin") checks.push(() => checkHealth(origin, fetchImpl));
  if (only !== "health") checks.push(() => checkCredentialsSignIn(origin, fetchImpl));

  /** @type {CheckResult[]} */
  const results = [];
  for (const check of checks) {
    let result = await check();
    for (let attempt = 2; !result.ok && attempt <= attempts; attempt++) {
      log(`${result.name}: ${result.detail}; trying again (attempt ${attempt} of ${attempts})`);
      await sleep(waitMs);
      result = await check();
    }
    log(`${result.ok ? "PASS" : "FAIL"} ${result.name}: ${result.detail}`);
    results.push(result);
  }
  return { ok: results.every((r) => r.ok), results };
}

/**
 * The id of the deployment a production URL serves now (Vercel API).
 * @param {string} url
 * @param {{ token: string, teamId?: string, fetchImpl?: Fetch }} options
 */
export async function currentDeploymentId(url, { token, teamId, fetchImpl = fetch }) {
  const host = new URL(originOf(url)).host;
  const query = teamId ? `?teamId=${encodeURIComponent(teamId)}` : "";
  const res = await request(
    fetchImpl,
    `https://api.vercel.com/v13/deployments/${encodeURIComponent(host)}${query}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (res.status !== 200) throw new Error(`Vercel API: HTTP ${res.status}`);
  const body = /** @type {{id?: unknown, target?: unknown} | null} */ (
    await res.json().catch(() => null)
  );
  if (typeof body?.id !== "string" || !/^dpl_[A-Za-z0-9]+$/.test(body.id)) {
    throw new Error("Vercel API: no deployment id in the answer");
  }
  if (body.target !== "production")
    throw new Error("Vercel API: that URL isn't a production deployment");
  return body.id;
}

/** @param {string[]} argv */
async function main(argv) {
  const [command, url, ...rest] = argv;
  const opt = (/** @type {string} */ flag) => {
    const i = rest.indexOf(flag);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  if (!url || (command !== "check" && command !== "current-deployment")) {
    console.error(
      "usage: node scripts/smoke-test.mjs check <url> [--only health|signin] [--attempts 3] [--wait 10]\n" +
        "       node scripts/smoke-test.mjs current-deployment <url>"
    );
    return 2;
  }

  if (command === "current-deployment") {
    const token = process.env.VERCEL_TOKEN;
    if (!token) {
      console.error("VERCEL_TOKEN is not set");
      return 2;
    }
    try {
      console.log(await currentDeploymentId(url, { token, teamId: process.env.VERCEL_ORG_ID }));
      return 0;
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Vercel API request failed");
      return 1;
    }
  }

  const only = opt("--only");
  if (only !== undefined && only !== "health" && only !== "signin") {
    console.error("--only must be health or signin");
    return 2;
  }
  const { ok } = await smokeTest(url, {
    only,
    attempts: Number(opt("--attempts") ?? 3),
    waitMs: Number(opt("--wait") ?? 10) * 1000,
    log: (line) => console.log(line),
  });
  console.log(ok ? "Smoke test passed." : "Smoke test FAILED.");
  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
