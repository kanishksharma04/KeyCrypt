import { describe, expect, it } from "vitest";
import { adminEmails, adminEmailsProblem, isAdminEmail } from "../admin";
import { configHealth } from "../config-health";
import { checkEnv } from "../env-check.mjs";

describe("ADMIN_EMAILS", () => {
  const env = { ADMIN_EMAILS: " Ops@Example.com, ,second@example.org " };

  it("is a comma-separated list, case-insensitive, blanks ignored", () => {
    expect(adminEmails(env)).toEqual(["ops@example.com", "second@example.org"]);
    expect(isAdminEmail("OPS@example.com", env)).toBe(true);
    expect(isAdminEmail("other@example.com", env)).toBe(false);
    expect(isAdminEmail(null, env)).toBe(false);
    expect(adminEmails({})).toEqual([]);
    expect(isAdminEmail("ops@example.com", {})).toBe(false);
  });

  it("is validated", () => {
    expect(adminEmailsProblem("a@b.co, c@d.org")).toBeNull();
    expect(adminEmailsProblem("")).toBeNull();
    expect(adminEmailsProblem("a@b.co; c@d.org")).not.toBeNull();
    expect(adminEmailsProblem("not-an-email")).not.toBeNull();
    const report = checkEnv({ ADMIN_EMAILS: "nope" });
    expect(report.invalid).toContainEqual({
      name: "ADMIN_EMAILS",
      reason: "must be a comma-separated list of email addresses",
    });
  });
});

describe("configuration health", () => {
  const byName = (env: Record<string, string>) =>
    Object.fromEntries(configHealth(env).map((c) => [c.name, c.state]));

  it("reports what is set up, by name only", () => {
    const all = configHealth({
      NODE_ENV: "production",
      SMTP_HOST: "smtp.example.com",
      UPSTASH_REDIS_REST_URL: "https://x.upstash.io",
      UPSTASH_REDIS_REST_TOKEN: "secret-token-value",
      CRON_SECRET: "a-cron-secret-value",
      TOTP_ENCRYPTION_KEY: "key",
      SIGNUPS: "invite",
      SIGNUP_INVITE_CODE: "an-invite-code-123",
    });
    expect(all.every((c) => c.state === "ok")).toBe(true);
    // Never a value.
    const text = JSON.stringify(all);
    for (const secret of ["secret-token-value", "a-cron-secret-value", "an-invite-code-123"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("flags what's missing or risky", () => {
    const states = byName({ NODE_ENV: "production", SIGNUPS: "invite", DEMO_MODE: "1" });
    expect(states).toEqual({
      "Email (SMTP)": "warn",
      "Shared rate limits (Upstash Redis)": "warn",
      "Daily cleanup job (CRON_SECRET)": "off",
      "Two-factor sign-in (TOTP_ENCRYPTION_KEY)": "warn",
      "Sign-ups (SIGNUPS)": "warn",
      "Demo mode (DEMO_MODE)": "warn",
    });
  });
});
