import { describe, expect, it } from "vitest";
import { mailErrorCode } from "../mail-error";

describe("mailErrorCode", () => {
  it("returns a nodemailer-style code", () => {
    expect(mailErrorCode(Object.assign(new Error("x"), { code: "EAUTH" }))).toBe("EAUTH");
    expect(mailErrorCode({ code: "ECONNECTION" })).toBe("ECONNECTION");
  });

  it("never returns free text, which could hold an address or host", () => {
    expect(mailErrorCode({ code: "user@example.com" })).toBeNull();
    expect(mailErrorCode({ code: "550 mailbox unavailable" })).toBeNull();
    expect(mailErrorCode({ code: "E".repeat(21) })).toBeNull();
    expect(mailErrorCode({ code: 535 })).toBeNull();
  });

  it("handles values that aren't errors", () => {
    expect(mailErrorCode(null)).toBeNull();
    expect(mailErrorCode(undefined)).toBeNull();
    expect(mailErrorCode("EAUTH")).toBeNull();
  });
});
