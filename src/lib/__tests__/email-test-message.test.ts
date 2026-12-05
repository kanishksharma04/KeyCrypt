import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMail = vi.hoisted(() => vi.fn());
vi.mock("nodemailer", () => ({
  default: { createTransport: vi.fn(() => ({ sendMail })) },
}));

vi.mock("@/lib/app-url", () => ({ appUrl: () => "https://vault.example.com" }));

import { emailDeliveryAvailable, sendTestEmail, TEST_EMAIL_SUBJECT } from "../email";

beforeEach(() => {
  sendMail.mockReset().mockResolvedValue({});
  vi.unstubAllEnvs();
});

describe("sendTestEmail", () => {
  it("sends a fixed message with no links to the given address", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await sendTestEmail("ops@example.com");
    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0]?.[0] as { to: string; subject: string; html: string };
    expect(mail.to).toBe("ops@example.com");
    expect(mail.subject).toBe(TEST_EMAIL_SUBJECT);
    expect(mail.html).toContain("email delivery works");
    expect(mail.html).not.toMatch(/href=|https?:\/\//);
  });
});

describe("emailDeliveryAvailable", () => {
  it("is false in production without SMTP_HOST", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SMTP_HOST", "");
    vi.stubEnv("E2E", "");
    expect(emailDeliveryAvailable()).toBe(false);
    vi.stubEnv("SMTP_HOST", "smtp.example.com");
    expect(emailDeliveryAvailable()).toBe(true);
  });
});
