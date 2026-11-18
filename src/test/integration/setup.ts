import { afterAll, beforeEach, vi } from "vitest";
import { db } from "@/lib/db";
import { resetAuditPruneStateForTests } from "@/lib/audit";
import { resetRateLimitStateForTests } from "@/lib/rate-limit";
import { getRedis } from "@/lib/redis";
import { clearTestCookies, resetDatabase, setTestRequestHeaders, signOutTestUser } from "./helpers";

// Rate limits must stay local to the test process and reset between tests, never
// a shared store: a developer's .env may hold real Upstash credentials, and Prisma
// and dotenv load .env. Empty strings rather than deletes, so a later dotenv load
// (which never overwrites a variable that's already set) can't bring them back.
// getRedis() reads these lazily, so this runs before any rate-limit call.
process.env.UPSTASH_REDIS_REST_URL = "";
process.env.UPSTASH_REDIS_REST_TOKEN = "";
if (getRedis() !== null) {
  throw new Error("Integration tests must not use a shared Upstash store.");
}

// ─── Framework mocks (apply to every integration test file) ──────────────────

// auth() returns whatever session the test chose with signInAs().
vi.mock("@/lib/auth", async () => {
  const { getMockSession } = await import("./helpers");
  return {
    auth: vi.fn(async () => getMockSession()),
    signIn: vi.fn(),
    signOut: vi.fn(),
    handlers: {},
  };
});

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));

// cookies() is backed by an in-memory jar the tests can inspect and edit.
vi.mock("next/headers", async () => {
  const { testCookieJar, getTestRequestHeaders } = await import("./helpers");
  return {
    headers: vi.fn(async () => getTestRequestHeaders()),
    cookies: vi.fn(async () => testCookieJar),
  };
});

// ─── Per-test isolation ──────────────────────────────────────────────────────

beforeEach(async () => {
  signOutTestUser();
  clearTestCookies();
  setTestRequestHeaders({});
  resetRateLimitStateForTests();
  resetAuditPruneStateForTests();
  await resetDatabase();
});

afterAll(async () => {
  await db.$disconnect();
});
