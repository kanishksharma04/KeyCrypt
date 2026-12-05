import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import nodemailer from "nodemailer";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { REAUTH_REQUIRED_ERROR } from "@/lib/action-errors";
import { AccountDisabledError, authorizeCredentials } from "@/lib/authorize-credentials";
import { checkTokenVersion } from "@/lib/session-version";
import { CRON_RUN_ACTION } from "@/lib/cron-auth";
import { TEST_EMAIL_FAILED, TEST_EMAIL_NOT_CONFIGURED } from "@/lib/action-errors";
import {
  adminFindUserAction,
  adminSendTestEmailAction,
  adminSetUserDisabledAction,
  getAdminOverviewAction,
  isAdminAction,
} from "@/server/admin-actions";
import {
  clearTestCookies,
  createTestUser,
  grantRecentReauth,
  signInAs,
} from "@/test/integration/helpers";

// The operator page: who may use it, what it shows (never vault data), and
// disabling accounts.

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
let ops: TestUser;
let alice: TestUser;
const PASSWORD = "Alice-Account-Pass-9!";

beforeEach(async () => {
  vi.stubEnv("ADMIN_EMAILS", "ops@test.local, other-ops@test.local");
  ops = await createTestUser({ email: "ops@test.local", name: "Operator" });
  alice = await createTestUser({ email: "alice@test.local", name: "Alice" });
  await db.user.update({
    where: { id: alice.id },
    data: { passwordHash: await hashPassword(PASSWORD) },
  });
  // Alice has a vault with an item: none of it may appear on the admin page.
  await db.vaultMeta.create({
    data: {
      userId: alice.id,
      cryptoVersion: 2,
      kdf: "argon2id",
      salt: "c2FsdHNhbHRzYWx0c2FsdA==",
      verificationBlob: "dmVyaWZpZXItY2lwaGVydGV4dA==",
      verificationIv: "aXYtaXYtaXYtaXYt",
      wrappedVaultKey: "d3JhcHBlZC12YXVsdC1rZXk=",
      wrapIv: "aXYtaXYtaXYtaXYt",
    },
  });
  await db.vaultItem.create({
    data: {
      id: "3f2b8c1e-5d4a-4b6f-9e7d-1a2b3c4d5e6f",
      userId: alice.id,
      type: "LOGIN",
      ciphertext: "c2VjcmV0LWNpcGhlcnRleHQ=",
      iv: "aXYtaXYtaXYtaXYt",
    },
  });
  signInAs(ops);
  await grantRecentReauth(ops.id);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("who may use it", () => {
  it("only accounts in ADMIN_EMAILS, and only after a password confirmation", async () => {
    expect(await isAdminAction()).toBe(true);

    clearTestCookies();
    expect(await getAdminOverviewAction()).toEqual({ error: REAUTH_REQUIRED_ERROR });

    signInAs(alice);
    await grantRecentReauth(alice.id);
    expect(await isAdminAction()).toBe(false);
    const notFound = { error: "Not found" };
    expect(await getAdminOverviewAction()).toEqual(notFound);
    expect(await adminFindUserAction({ email: "ops@test.local" })).toEqual(notFound);
    expect(await adminSetUserDisabledAction({ userId: ops.id, disabled: true })).toEqual(notFound);
    expect((await db.user.findUniqueOrThrow({ where: { id: ops.id } })).disabledAt).toBeNull();
  });

  it("nobody when ADMIN_EMAILS is empty", async () => {
    vi.stubEnv("ADMIN_EMAILS", "");
    expect(await isAdminAction()).toBe(false);
    expect(await getAdminOverviewAction()).toEqual({ error: "Not found" });
  });
});

describe("the overview", () => {
  it("counts accounts and lists recent sign-ups, with no vault data", async () => {
    await db.auditLog.create({ data: { action: CRON_RUN_ACTION, metadata: { deleted: 0 } } });
    const overview = await getAdminOverviewAction();
    if ("error" in overview) throw new Error(overview.error);
    expect(overview).toMatchObject({ userCount: 2, disabledCount: 0, newLast7Days: 2 });
    expect(overview.recentSignups.map((u) => u.email).sort()).toEqual([
      "alice@test.local",
      "ops@test.local",
    ]);
    expect(overview.recentSignups.find((u) => u.email === "alice@test.local")).toMatchObject({
      name: "Alice",
      verified: true,
      hasVault: true,
      isAdmin: false,
      disabledAt: null,
    });
    expect(overview.lastCronRun).not.toBeNull();
    expect(overview.health.length).toBeGreaterThan(0);

    const text = JSON.stringify(overview);
    for (const secret of ["c2VjcmV0", "d3JhcHBlZC", "dmVyaWZpZXI", "passwordHash", "ciphertext"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("finds one account by email, without echoing bad input", async () => {
    expect(await adminFindUserAction({ email: "ALICE@test.local" })).toMatchObject({
      user: { id: alice.id, email: "alice@test.local" },
    });
    expect(await adminFindUserAction({ email: "nobody@test.local" })).toEqual({ user: null });
    expect(await adminFindUserAction({ email: "<script>" })).toEqual({ error: "Invalid input" });
  });
});

describe("disabling an account", () => {
  const signIn = () =>
    authorizeCredentials(
      { email: "alice@test.local", password: PASSWORD },
      new Request("http://localhost/api/auth/callback/credentials", {
        method: "POST",
        headers: { "x-real-ip": "203.0.113.9" },
      })
    );

  it("refuses sign-in, ends sessions, is recorded, and can be undone", async () => {
    const before = await db.user.findUniqueOrThrow({ where: { id: alice.id } });
    expect(await adminSetUserDisabledAction({ userId: alice.id, disabled: true })).toEqual({});

    const after = await db.user.findUniqueOrThrow({ where: { id: alice.id } });
    expect(after.disabledAt).toBeInstanceOf(Date);
    expect(after.tokenVersion).toBe(before.tokenVersion + 1);
    await expect(signIn()).rejects.toBeInstanceOf(AccountDisabledError);
    // An existing session (even one with the new token version) is refused.
    expect(
      await checkTokenVersion({ sub: alice.id, tokenVersion: after.tokenVersion, verCheckedAt: 0 })
    ).toBeNull();
    // The vault is untouched.
    expect(await db.vaultItem.count({ where: { userId: alice.id } })).toBe(1);
    expect(await adminSetUserDisabledAction({ userId: alice.id, disabled: true })).toEqual({
      error: "Already disabled.",
    });

    expect(await adminSetUserDisabledAction({ userId: alice.id, disabled: false })).toEqual({});
    expect(await signIn()).toMatchObject({ email: "alice@test.local" });

    const actions = await db.auditLog.findMany({
      where: { userId: ops.id },
      orderBy: { createdAt: "asc" },
      select: { action: true, metadata: true },
    });
    expect(actions).toEqual([
      { action: "admin.user.disabled", metadata: { target: alice.id } },
      { action: "admin.user.enabled", metadata: { target: alice.id } },
    ]);
    // Nothing in Alice's own activity log (it would carry the operator's IP).
    expect(await db.auditLog.count({ where: { userId: alice.id } })).toBe(0);
  });

  it("never your own account, an unknown one or invalid input", async () => {
    expect(await adminSetUserDisabledAction({ userId: ops.id, disabled: true })).toEqual({
      error: "You can't disable your own account here.",
    });
    expect(
      await adminSetUserDisabledAction({ userId: "cnosuchuser00000000000001", disabled: true })
    ).toEqual({ error: "Not found" });
    expect(await adminSetUserDisabledAction({ userId: "x", disabled: true })).toEqual({
      error: "Invalid input",
    });
  });

  it("a disabled operator loses the admin page too", async () => {
    await db.user.update({ where: { id: ops.id }, data: { disabledAt: new Date() } });
    expect(await isAdminAction()).toBe(false);
    expect(await getAdminOverviewAction()).toEqual({ error: "Not found" });
  });
});

describe("test email", () => {
  const testEmailLog = (userId: string) =>
    db.auditLog.findMany({
      where: { userId, action: "admin.email.test" },
      select: { metadata: true },
    });

  it("goes to the operator's own address and is recorded", async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    vi.spyOn(nodemailer, "createTransport").mockReturnValue({ sendMail } as never);
    vi.spyOn(console, "log").mockImplementation(() => {});

    expect(await adminSendTestEmailAction({})).toEqual({ success: true });
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0]?.[0]).toMatchObject({ to: "ops@test.local" });
    expect(await testEmailLog(ops.id)).toEqual([{ metadata: { delivered: true } }]);
  });

  it("is refused to other users and without a recent confirmation", async () => {
    const createTransport = vi.spyOn(nodemailer, "createTransport");

    clearTestCookies();
    expect(await adminSendTestEmailAction({})).toEqual({ error: REAUTH_REQUIRED_ERROR });

    signInAs(alice);
    await grantRecentReauth(alice.id);
    expect(await adminSendTestEmailAction({})).toEqual({ error: "Not found" });

    expect(createTransport).not.toHaveBeenCalled();
    expect(await db.auditLog.count({ where: { action: "admin.email.test" } })).toBe(0);
  });

  it("reports a failure without SMTP details", async () => {
    const failure = Object.assign(
      new Error("535 Authentication failed for mailer@smtp.hidden.test"),
      {
        code: "EAUTH",
      }
    );
    vi.spyOn(nodemailer, "createTransport").mockReturnValue({
      sendMail: vi.fn().mockRejectedValue(failure),
    } as never);
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await adminSendTestEmailAction({});
    expect(result).toEqual({ error: TEST_EMAIL_FAILED });
    expect(JSON.stringify(result)).not.toContain("smtp.hidden.test");
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("smtp.hidden.test");
    expect(await testEmailLog(ops.id)).toEqual([{ metadata: { delivered: false } }]);
  });

  it("says email isn't configured on a production server without SMTP", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SMTP_HOST", "");
    vi.stubEnv("E2E", "");
    const createTransport = vi.spyOn(nodemailer, "createTransport");
    expect(await adminSendTestEmailAction({})).toEqual({ error: TEST_EMAIL_NOT_CONFIGURED });
    expect(createTransport).not.toHaveBeenCalled();
  });

  it("rejects input", async () => {
    expect(await adminSendTestEmailAction({ to: "alice@test.local" } as never)).toEqual({
      error: "Invalid input",
    });
  });
});
