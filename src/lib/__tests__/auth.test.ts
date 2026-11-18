import { beforeEach, describe, expect, it, vi } from "vitest";

// src/lib/auth.ts's auth() must fail closed whatever Auth.js returns. Auth.js
// itself is mocked: nextAuthResult is what its auth() resolves to.
const { nextAuthResult } = vi.hoisted(() => ({ nextAuthResult: { value: null as unknown } }));

vi.mock("next-auth", () => ({
  CredentialsSignin: class CredentialsSignin extends Error {},
  default: () => ({
    auth: async () => nextAuthResult.value,
    handlers: {},
    signIn: async () => undefined,
    signOut: async () => undefined,
  }),
}));
vi.mock("next-auth/providers/credentials", () => ({ default: (config: unknown) => config }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
vi.mock("@/lib/db", () => ({ db: {} }));

const { auth } = await import("../auth");

describe("auth()", () => {
  beforeEach(() => {
    nextAuthResult.value = null;
  });

  it("returns null for Auth.js's configuration-error object (GHSA-8fpg-xm3f-6cx3)", async () => {
    nextAuthResult.value = {
      message:
        "There was a problem with the server configuration. Check the server logs for more information.",
    };
    expect(await auth()).toBeNull();
  });

  it("returns null for a session without a user id", async () => {
    nextAuthResult.value = {
      user: { email: "a@example.com" },
      expires: "2099-01-01T00:00:00.000Z",
    };
    expect(await auth()).toBeNull();
  });

  it("returns null when signed out", async () => {
    expect(await auth()).toBeNull();
  });

  it("returns a session that names a user", async () => {
    const session = { user: { id: "user_123" }, expires: "2099-01-01T00:00:00.000Z" };
    nextAuthResult.value = session;
    expect(await auth()).toBe(session);
  });
});
