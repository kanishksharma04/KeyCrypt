import { describe, expect, it } from "vitest";
import { inviteCodeMatches, signupMode } from "../signups";

describe("signupMode", () => {
  it("is open by default", () => {
    expect(signupMode({})).toBe("open");
    expect(signupMode({ SIGNUPS: "" })).toBe("open");
    expect(signupMode({ SIGNUPS: "open" })).toBe("open");
  });

  it("reads invite and closed, ignoring case and spaces", () => {
    expect(signupMode({ SIGNUPS: "invite" })).toBe("invite");
    expect(signupMode({ SIGNUPS: " Closed " })).toBe("closed");
  });

  it("treats an unknown value as closed, so a typo never opens registration", () => {
    expect(signupMode({ SIGNUPS: "close" })).toBe("closed");
    expect(signupMode({ SIGNUPS: "yes" })).toBe("closed");
  });
});

describe("inviteCodeMatches", () => {
  const env = { SIGNUP_INVITE_CODE: "family-only-2026" };

  it("accepts the exact code, with surrounding spaces trimmed", () => {
    expect(inviteCodeMatches("family-only-2026", env)).toBe(true);
    expect(inviteCodeMatches("  family-only-2026 ", env)).toBe(true);
  });

  it("refuses any other code", () => {
    expect(inviteCodeMatches("family-only-2025", env)).toBe(false);
    expect(inviteCodeMatches("family-only", env)).toBe(false);
    expect(inviteCodeMatches("", env)).toBe(false);
    expect(inviteCodeMatches("FAMILY-ONLY-2026", env)).toBe(false);
  });

  it("never matches without a configured code of at least 12 characters", () => {
    expect(inviteCodeMatches("", {})).toBe(false);
    expect(inviteCodeMatches("short", { SIGNUP_INVITE_CODE: "short" })).toBe(false);
  });
});
