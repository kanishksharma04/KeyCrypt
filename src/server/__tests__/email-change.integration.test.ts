import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { REAUTH_REQUIRED_ERROR } from "@/lib/action-errors";
import { EMAIL_CHANGE_LINK_INVALID, EMAIL_CHANGE_SENT } from "@/lib/action-errors";
import { createTestUser, grantRecentReauth, signInAs } from "@/test/integration/helpers";

// Who gets which email (no real mail is sent in tests).
const sent = vi.hoisted(() => ({
  confirmation: [] as { to: string; userId: string; token: string }[],
  notice: [] as { to: string; newEmail: string }[],
  taken: [] as string[],
}));

vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendEmailChangeConfirmation: vi.fn(async (to: string, userId: string, token: string) => {
    sent.confirmation.push({ to, userId, token });
  }),
  sendEmailChangeNotice: vi.fn(async (to: string, newEmail: string) => {
    sent.notice.push({ to, newEmail });
  }),
  sendEmailTakenNotice: vi.fn(async (to: string) => {
    sent.taken.push(to);
  }),
}));

const { confirmEmailChangeAction, requestEmailChangeAction } =
  await import("@/server/account-actions");

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
let alice: TestUser;

beforeEach(async () => {
  sent.confirmation.length = 0;
  sent.notice.length = 0;
  sent.taken.length = 0;
  alice = await createTestUser({ email: "alice@test.local" });
  signInAs(alice);
});

async function requestAs(user: TestUser, newEmail: string) {
  await grantRecentReauth(user.id);
  return requestEmailChangeAction({ newEmail });
}

describe("requestEmailChangeAction", () => {
  it("needs a recent account-password confirmation", async () => {
    expect(await requestEmailChangeAction({ newEmail: "new@test.local" })).toEqual({
      error: REAUTH_REQUIRED_ERROR,
    });
    expect(sent.confirmation).toHaveLength(0);
  });

  it("sends a link to the new address (lower-cased) and a notice to the current one", async () => {
    expect(await requestAs(alice, "  New@Test.LOCAL ")).toEqual({ message: EMAIL_CHANGE_SENT });
    expect(sent.confirmation).toEqual([
      { to: "new@test.local", userId: alice.id, token: expect.stringMatching(/^[0-9a-f]{64}$/) },
    ]);
    expect(sent.notice).toEqual([{ to: "alice@test.local", newEmail: "new@test.local" }]);
    const tokens = await db.verificationToken.findMany();
    expect(tokens.map((t) => t.identifier)).toEqual([`change-email:${alice.id}:new@test.local`]);
    // Valid for an hour.
    const minutes = (tokens[0]!.expires.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(55);
    expect(minutes).toBeLessThanOrEqual(60);
  });

  it("answers the same for an address that already has an account, without a link", async () => {
    await createTestUser({ email: "taken@test.local" });
    expect(await requestAs(alice, "taken@test.local")).toEqual({ message: EMAIL_CHANGE_SENT });
    expect(sent.confirmation).toHaveLength(0);
    expect(sent.taken).toEqual(["taken@test.local"]);
    expect(sent.notice).toEqual([{ to: "alice@test.local", newEmail: "taken@test.local" }]);
    expect(await db.verificationToken.count()).toBe(0);
  });

  it("refuses the current address and invalid input without echoing it", async () => {
    expect(await requestAs(alice, "ALICE@test.local")).toEqual({
      error: "That's already your email address.",
    });
    expect(await requestAs(alice, "not-an-email")).toEqual({ error: "Invalid input" });
  });

  it("is rate limited per user", async () => {
    for (let i = 0; i < 3; i++) {
      expect(await requestAs(alice, `new${i}@test.local`)).toEqual({ message: EMAIL_CHANGE_SENT });
    }
    expect(await requestAs(alice, "new9@test.local")).toEqual({
      error: "Too many requests. Try again in an hour.",
    });
  });
});

describe("confirmEmailChangeAction", () => {
  it("changes the email, marks it verified, ends every session and records it", async () => {
    await requestAs(alice, "new@test.local");
    const { token } = sent.confirmation[0]!;
    const before = await db.user.findUniqueOrThrow({ where: { id: alice.id } });

    expect(
      await confirmEmailChangeAction({ userId: alice.id, email: "new@test.local", token })
    ).toEqual({ email: "new@test.local" });

    const after = await db.user.findUniqueOrThrow({ where: { id: alice.id } });
    expect(after.email).toBe("new@test.local");
    expect(after.emailVerified).toBeInstanceOf(Date);
    expect(after.tokenVersion).toBe(before.tokenVersion + 1);
    expect(await db.verificationToken.count()).toBe(0);
    const actions = (await db.auditLog.findMany({ where: { userId: alice.id } })).map(
      (a) => a.action
    );
    expect(actions).toEqual(
      expect.arrayContaining(["auth.email.change_requested", "auth.email.changed"])
    );

    // Single use.
    expect(
      await confirmEmailChangeAction({ userId: alice.id, email: "new@test.local", token })
    ).toEqual({ error: EMAIL_CHANGE_LINK_INVALID });
  });

  it("refuses a wrong token, another user's id or a different address", async () => {
    await requestAs(alice, "new@test.local");
    const { token } = sent.confirmation[0]!;
    const bob = await createTestUser({ email: "bob@test.local" });
    for (const input of [
      { userId: alice.id, email: "new@test.local", token: "0".repeat(64) },
      { userId: bob.id, email: "new@test.local", token },
      { userId: alice.id, email: "other@test.local", token },
    ]) {
      expect(await confirmEmailChangeAction(input)).toEqual({ error: EMAIL_CHANGE_LINK_INVALID });
    }
    expect((await db.user.findUniqueOrThrow({ where: { id: alice.id } })).email).toBe(
      "alice@test.local"
    );
  });

  it("only the newest request's link works", async () => {
    await requestAs(alice, "first@test.local");
    await requestAs(alice, "second@test.local");
    const [first, second] = sent.confirmation;
    expect(
      await confirmEmailChangeAction({
        userId: alice.id,
        email: "first@test.local",
        token: first!.token,
      })
    ).toEqual({ error: EMAIL_CHANGE_LINK_INVALID });
    expect(
      await confirmEmailChangeAction({
        userId: alice.id,
        email: "second@test.local",
        token: second!.token,
      })
    ).toEqual({ email: "second@test.local" });
  });

  it("refuses an expired link", async () => {
    await requestAs(alice, "new@test.local");
    await db.verificationToken.updateMany({ data: { expires: new Date(Date.now() - 1000) } });
    expect(
      await confirmEmailChangeAction({
        userId: alice.id,
        email: "new@test.local",
        token: sent.confirmation[0]!.token,
      })
    ).toEqual({ error: EMAIL_CHANGE_LINK_INVALID });
  });

  it("refuses if the address was taken by someone else in the meantime", async () => {
    await requestAs(alice, "new@test.local");
    await createTestUser({ email: "NEW@test.local" });
    expect(
      await confirmEmailChangeAction({
        userId: alice.id,
        email: "new@test.local",
        token: sent.confirmation[0]!.token,
      })
    ).toEqual({ error: EMAIL_CHANGE_LINK_INVALID });
    expect((await db.user.findUniqueOrThrow({ where: { id: alice.id } })).email).toBe(
      "alice@test.local"
    );
  });
});
