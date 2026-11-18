import { describe, expect, it } from "vitest";
import { hasSession, signedInOrNull } from "../session-guard";

// The error object Auth.js v5 returns from auth() when its server configuration
// is broken (GHSA-8fpg-xm3f-6cx3). Truthy, so `!!session` would let it through.
const CONFIG_ERROR = {
  message:
    "There was a problem with the server configuration. Check the server logs for more information.",
};

const VALID = {
  user: { id: "user_123", email: "a@example.com" },
  expires: "2099-01-01T00:00:00.000Z",
};

describe("hasSession", () => {
  it("treats null and undefined as signed out", () => {
    expect(hasSession(null)).toBe(false);
    expect(hasSession(undefined)).toBe(false);
  });

  it("treats Auth.js's configuration-error object as signed out", () => {
    expect(Boolean(CONFIG_ERROR)).toBe(true); // what made `!!req.auth` fail open
    expect(hasSession(CONFIG_ERROR)).toBe(false);
  });

  it("treats a session without a user id as signed out", () => {
    expect(hasSession({ expires: VALID.expires })).toBe(false);
    expect(hasSession({ user: null, expires: VALID.expires })).toBe(false);
    expect(hasSession({ user: { email: "a@example.com" }, expires: VALID.expires })).toBe(false);
    expect(hasSession({ user: { id: "" }, expires: VALID.expires })).toBe(false);
    expect(hasSession({ user: { id: 42 }, expires: VALID.expires })).toBe(false);
  });

  it("treats non-objects as signed out", () => {
    expect(hasSession("session")).toBe(false);
    expect(hasSession(1)).toBe(false);
    expect(hasSession(true)).toBe(false);
  });

  it("accepts a session that names a user", () => {
    expect(hasSession(VALID)).toBe(true);
  });
});

describe("signedInOrNull", () => {
  it("returns the session only when it names a user", () => {
    expect(signedInOrNull(VALID)).toBe(VALID);
    expect(signedInOrNull(CONFIG_ERROR)).toBeNull();
    expect(signedInOrNull(null)).toBeNull();
  });
});
