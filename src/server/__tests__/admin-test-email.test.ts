import { beforeEach, describe, expect, it, vi } from "vitest";

// adminSendTestEmailAction with its dependencies mocked: who may send, what the
// browser gets back (never SMTP details) and what is logged.

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  findUnique: vi.fn(),
  requireRecentReauth: vi.fn(),
  emailDeliveryAvailable: vi.fn(),
  sendTestEmail: vi.fn(),
  logAudit: vi.fn(),
  adminTestEmail: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/db", () => ({ db: { user: { findUnique: mocks.findUnique } } }));
vi.mock("@/lib/reauth", () => ({ requireRecentReauth: mocks.requireRecentReauth }));
vi.mock("@/lib/email", () => ({
  emailDeliveryAvailable: mocks.emailDeliveryAvailable,
  sendTestEmail: mocks.sendTestEmail,
}));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/rate-limit", () => ({ rateLimiters: { adminTestEmail: mocks.adminTestEmail } }));

import { adminSendTestEmailAction } from "../admin-actions";
import {
  REAUTH_REQUIRED_ERROR,
  TEST_EMAIL_FAILED,
  TEST_EMAIL_NOT_CONFIGURED,
  TEST_EMAIL_TOO_MANY,
} from "@/lib/action-errors";

const OPERATOR = { id: "op-1", email: "ops@example.com", disabledAt: null };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ADMIN_EMAILS", "ops@example.com");
  mocks.auth.mockResolvedValue({ user: { id: OPERATOR.id, email: "stale@example.com" } });
  mocks.findUnique.mockResolvedValue(OPERATOR);
  mocks.requireRecentReauth.mockResolvedValue({ ok: true });
  mocks.emailDeliveryAvailable.mockReturnValue(true);
  mocks.sendTestEmail.mockResolvedValue({});
  mocks.adminTestEmail.mockResolvedValue(false);
});

describe("adminSendTestEmailAction", () => {
  it("sends to the operator's current address and records it", async () => {
    await expect(adminSendTestEmailAction({})).resolves.toEqual({ success: true });
    expect(mocks.sendTestEmail).toHaveBeenCalledWith("ops@example.com");
    expect(mocks.logAudit).toHaveBeenCalledWith("op-1", "admin.email.test", { delivered: true });
  });

  it("rejects any input, without echoing it", async () => {
    const result = await adminSendTestEmailAction({ to: "victim@example.com" } as never);
    expect(result).toEqual({ error: "Invalid input" });
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.sendTestEmail).not.toHaveBeenCalled();
  });

  it("needs a session", async () => {
    mocks.auth.mockResolvedValue(null);
    await expect(adminSendTestEmailAction({})).resolves.toEqual({ error: "Not authenticated" });
    expect(mocks.sendTestEmail).not.toHaveBeenCalled();
  });

  it("answers Not found to non-operators and disabled operators", async () => {
    mocks.findUnique.mockResolvedValue({ ...OPERATOR, email: "alice@example.com" });
    await expect(adminSendTestEmailAction({})).resolves.toEqual({ error: "Not found" });
    mocks.findUnique.mockResolvedValue({ ...OPERATOR, disabledAt: new Date() });
    await expect(adminSendTestEmailAction({})).resolves.toEqual({ error: "Not found" });
    expect(mocks.sendTestEmail).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
  });

  it("needs a recent account-password confirmation", async () => {
    mocks.requireRecentReauth.mockResolvedValue({ ok: false, error: REAUTH_REQUIRED_ERROR });
    await expect(adminSendTestEmailAction({})).resolves.toEqual({ error: REAUTH_REQUIRED_ERROR });
    expect(mocks.sendTestEmail).not.toHaveBeenCalled();
  });

  it("says so when email isn't configured", async () => {
    mocks.emailDeliveryAvailable.mockReturnValue(false);
    await expect(adminSendTestEmailAction({})).resolves.toEqual({
      error: TEST_EMAIL_NOT_CONFIGURED,
    });
    expect(mocks.sendTestEmail).not.toHaveBeenCalled();
  });

  it("is rate limited per operator", async () => {
    mocks.adminTestEmail.mockResolvedValue(true);
    await expect(adminSendTestEmailAction({})).resolves.toEqual({ error: TEST_EMAIL_TOO_MANY });
    expect(mocks.adminTestEmail).toHaveBeenCalledWith("op-1");
    expect(mocks.sendTestEmail).not.toHaveBeenCalled();
  });

  it("returns a generic error and logs only the error code when sending fails", async () => {
    const smtpError = Object.assign(
      new Error("535 5.7.8 Authentication failed for smtp-user@smtp.secret-host.example"),
      { code: "EAUTH", response: "535 5.7.8 smtp.secret-host.example says no" }
    );
    mocks.sendTestEmail.mockRejectedValue(smtpError);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await adminSendTestEmailAction({});
    expect(result).toEqual({ error: TEST_EMAIL_FAILED });
    expect(JSON.stringify(result)).not.toMatch(/secret-host|smtp-user|535/);

    const lines = JSON.stringify(logged.mock.calls);
    expect(lines).toContain("EAUTH");
    expect(lines).not.toMatch(/secret-host|smtp-user|535/);
    expect(mocks.logAudit).toHaveBeenCalledWith("op-1", "admin.email.test", { delivered: false });
    logged.mockRestore();
  });

  it("ignores error codes that don't look like codes", async () => {
    mocks.sendTestEmail.mockRejectedValue({ code: "smtp.secret-host.example refused" });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await adminSendTestEmailAction({});
    expect(JSON.stringify(logged.mock.calls)).not.toContain("secret-host");
    logged.mockRestore();
  });
});
