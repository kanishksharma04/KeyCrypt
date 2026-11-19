import { describe, expect, it } from "vitest";
import { signUpSchema, resetPasswordSchema } from "../auth";
import { changeMasterPasswordSchema, masterPasswordSchema } from "../vault";
import {
  isStrongPassword,
  MAX_PASSWORD_LENGTH,
  strongPasswordRules,
  WEAK_PASSWORD_MESSAGE,
} from "../password";

const PASSPHRASE = "correct horse battery staple tram";

describe("strongPasswordRules", () => {
  it("rejects weak passwords that have every character class", async () => {
    for (const weak of ["Password123!", "Qwerty123456!", "P@ssw0rd2026", "Summer2026!!"]) {
      const result = await strongPasswordRules.safeParseAsync(weak);
      expect(result.success, weak).toBe(false);
      expect(result.error?.issues.map((i) => i.message)).toContain(WEAK_PASSWORD_MESSAGE);
    }
  });

  it("accepts a long passphrase with no uppercase letter, digit or symbol", async () => {
    expect((await strongPasswordRules.safeParseAsync(PASSPHRASE)).success).toBe(true);
    expect(await isStrongPassword(PASSPHRASE)).toBe(true);
  });

  it("accepts strong passwords with mixed characters", async () => {
    expect((await strongPasswordRules.safeParseAsync("Breached-But-Long-Passw0rd!")).success).toBe(
      true
    );
  });

  it("still enforces the length limits", async () => {
    const short = await strongPasswordRules.safeParseAsync("x7#Qp!");
    expect(short.error?.issues[0]?.message).toBe("At least 12 characters");
    const long = await strongPasswordRules.safeParseAsync("a".repeat(MAX_PASSWORD_LENGTH + 1));
    expect(long.error?.issues[0]?.message).toBe("Maximum 128 characters");
  });
});

describe("password schemas use the strength rule", () => {
  it("sign-up and reset (account password)", async () => {
    const base = { name: "Test", email: "a@test.local" };
    expect(
      (
        await signUpSchema.safeParseAsync({
          ...base,
          password: "Password123!",
          confirmPassword: "Password123!",
        })
      ).success
    ).toBe(false);
    expect(
      (
        await signUpSchema.safeParseAsync({
          ...base,
          password: PASSPHRASE,
          confirmPassword: PASSPHRASE,
        })
      ).success
    ).toBe(true);
    expect(
      (
        await resetPasswordSchema.safeParseAsync({
          email: "a@test.local",
          token: "t",
          password: "Password123!",
          confirmPassword: "Password123!",
        })
      ).success
    ).toBe(false);
  });

  it("vault setup, recovery and change (master password)", async () => {
    expect(
      (
        await masterPasswordSchema.safeParseAsync({
          masterPassword: "Password123!",
          confirmPassword: "Password123!",
        })
      ).success
    ).toBe(false);
    expect(
      (
        await masterPasswordSchema.safeParseAsync({
          masterPassword: PASSPHRASE,
          confirmPassword: PASSPHRASE,
        })
      ).success
    ).toBe(true);
    expect(
      (
        await changeMasterPasswordSchema.safeParseAsync({
          currentPassword: "anything",
          newPassword: "Password123!",
          confirmPassword: "Password123!",
        })
      ).success
    ).toBe(false);
  });
});
