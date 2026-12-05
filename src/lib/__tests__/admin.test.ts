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
      EMAIL_FROM: "KeyCrypt <noreply@example.com>",
      ADMIN_EMAILS: "operator@example.com",
      OPERATOR_NAME: "Example Operator",
      OPERATOR_CONTACT: "privacy@example.com",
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
      "Daily cleanup job (CRON_SECRET)": "warn",
      "Operators (ADMIN_EMAILS)": "warn",
      "Operator name (OPERATOR_NAME)": "warn",
      "Operator contact (OPERATOR_CONTACT)": "warn",
      "Two-factor sign-in (TOTP_ENCRYPTION_KEY)": "warn",
      "Sign-ups (SIGNUPS)": "warn",
      "Demo mode (DEMO_MODE)": "warn",
    });
  });

  it("only marks missing optional services as off outside production", () => {
    const states = byName({ NODE_ENV: "development" });
    expect(states["Email (SMTP)"]).toBe("off");
    expect(states["Daily cleanup job (CRON_SECRET)"]).toBe("off");
    expect(states["Operators (ADMIN_EMAILS)"]).toBe("off");
    expect(states["Operator name (OPERATOR_NAME)"]).toBe("off");
    expect(states["Operator contact (OPERATOR_CONTACT)"]).toBe("off");
  });

  it("treats blank values as missing", () => {
    const states = byName({
      NODE_ENV: "production",
      CRON_SECRET: "  ",
      ADMIN_EMAILS: " , ",
      OPERATOR_NAME: " ",
      OPERATOR_CONTACT: "",
    });
    expect(states["Daily cleanup job (CRON_SECRET)"]).toBe("warn");
    expect(states["Operators (ADMIN_EMAILS)"]).toBe("warn");
    expect(states["Operator name (OPERATOR_NAME)"]).toBe("warn");
    expect(states["Operator contact (OPERATOR_CONTACT)"]).toBe("warn");
  });

  it("warns when SMTP is set up without a sender address in production", () => {
    const check = configHealth({ NODE_ENV: "production", SMTP_HOST: "smtp.example.com" }).find(
      (c) => c.name === "Email (SMTP)"
    );
    expect(check?.state).toBe("warn");
    expect(check?.detail).toContain("EMAIL_FROM");
  });

  it("flags malformed operator settings without echoing them", () => {
    const health = configHealth({
      NODE_ENV: "production",
      ADMIN_EMAILS: "not-an-email-address",
      OPERATOR_CONTACT: "call me maybe",
    });
    const states = Object.fromEntries(health.map((c) => [c.name, c.state]));
    expect(states["Operators (ADMIN_EMAILS)"]).toBe("warn");
    expect(states["Operator contact (OPERATOR_CONTACT)"]).toBe("warn");
    const text = JSON.stringify(health);
    expect(text).not.toContain("not-an-email-address");
    expect(text).not.toContain("call me maybe");
  });

  it("counts operator accounts without listing them", () => {
    const check = configHealth({
      NODE_ENV: "production",
      ADMIN_EMAILS: "a@example.com, b@example.com",
    }).find((c) => c.name === "Operators (ADMIN_EMAILS)");
    expect(check?.state).toBe("ok");
    expect(check?.detail).toContain("2 operator accounts");
    expect(check?.detail).not.toContain("a@example.com");
  });
});
