import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { authorizeCredentials, RateLimitedError } from "@/lib/authorize-credentials";
import { SIGN_IN_EMAIL_LIMIT_PER_HOUR } from "@/lib/rate-limit";

const PASSWORD = "Correct-Horse-9!";
const EMAIL = "alice@test.local";

/** A request as it reaches /api/auth/callback/credentials, from one client IP. */
function requestFrom(ip: string): Request {
  return new Request("http://localhost/api/auth/callback/credentials", {
    method: "POST",
    headers: { "x-real-ip": ip },
  });
}

async function attempt(ip: string, password: string, email = EMAIL) {
  return authorizeCredentials({ email, password }, requestFrom(ip));
}

describe("authorizeCredentials", () => {
  beforeEach(async () => {
    await db.user.create({
      data: { email: EMAIL, passwordHash: await hashPassword(PASSWORD), emailVerified: new Date() },
    });
  });

  it("signs in with the right password and rejects a wrong one", async () => {
    expect(await attempt("203.0.113.1", PASSWORD)).toMatchObject({ email: EMAIL });
    expect(await attempt("203.0.113.1", "wrong-password")).toBeNull();
  });

  it("signs in whatever the capitalisation of the email, ignoring spaces", async () => {
    expect(await attempt("203.0.113.1", PASSWORD, "  Alice@Test.LOCAL ")).toMatchObject({
      email: EMAIL,
    });
  });

  it("finds an account stored with capitals (from before emails were lower-cased)", async () => {
    await db.user.create({
      data: {
        email: "Bob@Test.Local",
        passwordHash: await hashPassword(PASSWORD),
        emailVerified: new Date(),
      },
    });
    expect(await attempt("203.0.113.1", PASSWORD, "bob@test.local")).toMatchObject({
      email: "Bob@Test.Local",
    });
  });

  it("returns null (not an error) for an unknown email", async () => {
    expect(await attempt("203.0.113.1", PASSWORD, "nobody@test.local")).toBeNull();
  });

  it("rejects the 6th attempt from one IP, even with the right password", async () => {
    for (let i = 0; i < 5; i++) {
      expect(await attempt("203.0.113.7", "wrong-password")).toBeNull();
    }
    const sixth = attempt("203.0.113.7", PASSWORD);
    await expect(sixth).rejects.toBeInstanceOf(RateLimitedError);
    await expect(sixth).rejects.toMatchObject({ code: "RATE_LIMITED" });

    // Another IP is unaffected.
    expect(await attempt("198.51.100.2", PASSWORD)).toMatchObject({ email: EMAIL });
  });

  it("rejects attempts on one account past the hourly ceiling, spread over many IPs", async () => {
    // 100 attempts, 4 per IP (under the per-IP limit of 5), from 25 addresses.
    for (let i = 0; i < SIGN_IN_EMAIL_LIMIT_PER_HOUR; i++) {
      expect(await attempt(`192.0.2.${Math.floor(i / 4) + 1}`, "wrong-password")).toBeNull();
    }
    await expect(attempt("192.0.2.200", PASSWORD)).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });

  it("doesn't let one IP lock someone else out of their account", async () => {
    // An attacker who knows the email hammers it from one address.
    let refused = 0;
    for (let i = 0; i < 150; i++) {
      try {
        expect(await attempt("203.0.113.66", "wrong-password")).toBeNull();
      } catch (err) {
        expect(err).toBeInstanceOf(RateLimitedError);
        refused++;
      }
    }
    // The attacker's own address is blocked after its 5 attempts...
    expect(refused).toBe(145);
    // ...and the account owner, from their own address, still signs in.
    expect(await attempt("198.51.100.20", PASSWORD)).toMatchObject({ email: EMAIL });
  });

  it("counts attempts against unknown emails too", async () => {
    for (let i = 0; i < 5; i++) {
      expect(await attempt("203.0.113.9", "x", `probe${i}@test.local`)).toBeNull();
    }
    await expect(attempt("203.0.113.9", "x", "probe5@test.local")).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });
});
