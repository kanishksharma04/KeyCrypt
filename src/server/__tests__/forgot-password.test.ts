import { beforeEach, describe, expect, it, vi } from "vitest";

// forgotPasswordAction with its dependencies mocked: servers that can't send email
// get one generic answer, and a failed send is logged without the address.

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  generateToken: vi.fn(),
  emailDeliveryAvailable: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  passwordReset: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { user: { findFirst: mocks.findFirst } } }));
vi.mock("@/lib/tokens", () => ({ generateToken: mocks.generateToken, consumeToken: vi.fn() }));
vi.mock("@/lib/email", () => ({
  emailDeliveryAvailable: mocks.emailDeliveryAvailable,
  sendPasswordResetEmail: mocks.sendPasswordResetEmail,
  sendVerificationEmail: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ rateLimiters: { passwordReset: mocks.passwordReset } }));

import { forgotPasswordAction } from "../auth-actions";
import { PASSWORD_RESET_UNAVAILABLE } from "@/lib/action-errors";

const EMAIL = "someone.private@example.com";

beforeEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
  mocks.emailDeliveryAvailable.mockReturnValue(true);
  mocks.passwordReset.mockResolvedValue(false);
  mocks.findFirst.mockResolvedValue({ email: EMAIL, passwordHash: "hash" });
  mocks.generateToken.mockResolvedValue("token-123");
  mocks.sendPasswordResetEmail.mockResolvedValue({});
});

describe("forgotPasswordAction", () => {
  it("sends a reset link when email delivery works", async () => {
    expect(await forgotPasswordAction({ email: EMAIL })).toEqual({ success: true });
    expect(mocks.sendPasswordResetEmail).toHaveBeenCalledWith(EMAIL, "token-123");
  });

  it("returns the same generic error for every address when the server can't send email", async () => {
    mocks.emailDeliveryAvailable.mockReturnValue(false);
    const known = await forgotPasswordAction({ email: EMAIL });
    mocks.findFirst.mockResolvedValue(null);
    const unknown = await forgotPasswordAction({ email: "nobody@example.com" });

    expect(known).toEqual({ error: PASSWORD_RESET_UNAVAILABLE });
    expect(unknown).toEqual(known);
    // Nothing is looked up, no token is made and nothing counts against the rate limit.
    expect(mocks.findFirst).not.toHaveBeenCalled();
    expect(mocks.generateToken).not.toHaveBeenCalled();
    expect(mocks.passwordReset).not.toHaveBeenCalled();
    expect(mocks.sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it("catches a failed send, logs only the error code and still answers success", async () => {
    mocks.sendPasswordResetEmail.mockRejectedValue(
      Object.assign(new Error(`550 mailbox ${EMAIL} unavailable at smtp.hidden.test`), {
        code: "EENVELOPE",
      })
    );
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});

    // Same answer as for an unknown address, so a failure doesn't reveal the account.
    expect(await forgotPasswordAction({ email: EMAIL })).toEqual({ success: true });
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(errorLog.mock.calls[0]?.[0]).toBe("[auth] Password reset email failed (EENVELOPE).");
    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).not.toContain(EMAIL);
    expect(logged).not.toContain("smtp.hidden.test");
  });

  it("logs a failure without a code as a bare line", async () => {
    mocks.sendPasswordResetEmail.mockRejectedValue(new Error(`no route to ${EMAIL}`));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await forgotPasswordAction({ email: EMAIL })).toEqual({ success: true });
    expect(errorLog.mock.calls).toEqual([["[auth] Password reset email failed."]]);
  });

  it("sends nothing for an unknown address", async () => {
    mocks.findFirst.mockResolvedValue(null);
    expect(await forgotPasswordAction({ email: "nobody@example.com" })).toEqual({ success: true });
    expect(mocks.sendPasswordResetEmail).not.toHaveBeenCalled();
  });
});
