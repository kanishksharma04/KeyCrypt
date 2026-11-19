import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { INVALID_INVITE_MESSAGE, SIGNUPS_CLOSED_MESSAGE } from "@/lib/signups";
import { signUpAction } from "@/server/auth-actions";

// SIGNUPS = open | invite | closed (src/lib/signups.ts), read on every request.

const PASSWORD = "Correct-Horse-9!";
const CODE = "family-only-2026";

function signUp(email: string, inviteCode?: string) {
  return signUpAction({
    name: "Test",
    email,
    password: PASSWORD,
    confirmPassword: PASSWORD,
    ...(inviteCode !== undefined && { inviteCode }),
  });
}

const saved = { SIGNUPS: process.env.SIGNUPS, SIGNUP_INVITE_CODE: process.env.SIGNUP_INVITE_CODE };

function setEnv(values: { SIGNUPS?: string; SIGNUP_INVITE_CODE?: string }) {
  for (const name of ["SIGNUPS", "SIGNUP_INVITE_CODE"] as const) {
    if (values[name] === undefined) delete process.env[name];
    else process.env[name] = values[name];
  }
}

beforeEach(async () => {
  // An existing account, to check that answers never reveal it.
  await db.user.create({
    data: {
      email: "taken@test.local",
      passwordHash: await hashPassword(PASSWORD),
      emailVerified: new Date(),
    },
  });
});

afterEach(() => setEnv(saved));

describe("SIGNUPS=open (the default)", () => {
  it("creates accounts without an invite code", async () => {
    setEnv({});
    expect(await signUp("new@test.local")).toMatchObject({ success: true });
    expect(await db.user.count()).toBe(2);
  });
});

describe("SIGNUPS=closed", () => {
  it("refuses every sign-up with the same answer, whether or not the email has an account", async () => {
    setEnv({ SIGNUPS: "closed" });
    expect(await signUp("new@test.local")).toEqual({ error: SIGNUPS_CLOSED_MESSAGE });
    expect(await signUp("taken@test.local")).toEqual({ error: SIGNUPS_CLOSED_MESSAGE });
    expect(await signUp("new@test.local", CODE)).toEqual({ error: SIGNUPS_CLOSED_MESSAGE });
    expect(await db.user.count()).toBe(1);
  });

  it("treats a misspelt value as closed", async () => {
    setEnv({ SIGNUPS: "close" });
    expect(await signUp("new@test.local")).toEqual({ error: SIGNUPS_CLOSED_MESSAGE });
    expect(await db.user.count()).toBe(1);
  });
});

describe("SIGNUPS=invite", () => {
  beforeEach(() => setEnv({ SIGNUPS: "invite", SIGNUP_INVITE_CODE: CODE }));

  it("creates an account with the right code", async () => {
    expect(await signUp("new@test.local", CODE)).toMatchObject({ success: true });
    expect(await db.user.findFirst({ where: { email: "new@test.local" } })).not.toBeNull();
  });

  it("refuses a missing or wrong code with the same answer for new and existing emails", async () => {
    expect(await signUp("new@test.local")).toEqual({ error: INVALID_INVITE_MESSAGE });
    expect(await signUp("new@test.local", "family-only-2025")).toEqual({
      error: INVALID_INVITE_MESSAGE,
    });
    expect(await signUp("taken@test.local", "wrong-code-0000")).toEqual({
      error: INVALID_INVITE_MESSAGE,
    });
    expect(await db.user.count()).toBe(1);
  });

  it("answers an existing email with the right code exactly like a new one", async () => {
    expect(await signUp("taken@test.local", CODE)).toEqual({ success: true, emailSent: false });
    expect(await db.user.count()).toBe(1);
  });

  it("counts wrong codes against the sign-up rate limit, so codes can't be guessed quickly", async () => {
    for (let i = 0; i < 3; i++) {
      expect(await signUp(`guess${i}@test.local`, `wrong-code-${i}000`)).toEqual({
        error: INVALID_INVITE_MESSAGE,
      });
    }
    // Even the right code is refused once this IP is over the limit (3 per hour).
    expect(await signUp("new@test.local", CODE)).toEqual({
      error: "Too many accounts created from this IP. Try again later.",
    });
    expect(await db.user.count()).toBe(1);
  });

  it("refuses everyone when no invite code is configured", async () => {
    setEnv({ SIGNUPS: "invite" });
    expect(await signUp("new@test.local", "")).toEqual({ error: INVALID_INVITE_MESSAGE });
    expect(await db.user.count()).toBe(1);
  });
});
