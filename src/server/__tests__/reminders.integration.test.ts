import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createTestUser, signInAs, signOutTestUser } from "@/test/integration/helpers";
import { confirmRecoveryKitSavedAction, getVaultRemindersAction } from "@/server/vault-actions";

// Dashboard reminders: recovery key saved? encrypted export recent?

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

async function vaultFor(user: TestUser, recovery: boolean) {
  await db.vaultMeta.create({
    data: {
      userId: user.id,
      cryptoVersion: 2,
      kdf: "argon2id",
      salt: "c2FsdHNhbHRzYWx0c2FsdA==",
      ...(recovery && {
        recoveryWrappedKey: "d3JhcHBlZA==",
        recoveryIv: "aXZpdml2aXZpdml2",
        recoveryCreatedAt: new Date(),
      }),
    },
  });
}

let alice: TestUser;
let bob: TestUser;

beforeEach(async () => {
  alice = await createTestUser({ email: "alice@test.local" });
  bob = await createTestUser({ email: "bob@test.local" });
});

describe("recovery key reminder", () => {
  it("reports a missing key, then an unconfirmed one, then ok once confirmed", async () => {
    await vaultFor(alice, false);
    signInAs(alice);
    expect((await getVaultRemindersAction())?.recoveryKit).toBe("missing");
    expect(await confirmRecoveryKitSavedAction()).toEqual({
      error: "There's no recovery key to confirm.",
    });

    await db.vaultMeta.update({
      where: { userId: alice.id },
      data: { recoveryWrappedKey: "d3JhcHBlZA==", recoveryIv: "aXZpdml2aXZpdml2" },
    });
    expect((await getVaultRemindersAction())?.recoveryKit).toBe("unconfirmed");

    expect(await confirmRecoveryKitSavedAction()).toEqual({});
    expect((await getVaultRemindersAction())?.recoveryKit).toBe("ok");
  });

  it("only confirms the signed-in user's own key", async () => {
    await vaultFor(alice, true);
    await vaultFor(bob, true);
    signInAs(alice);
    await confirmRecoveryKitSavedAction();
    const bobMeta = await db.vaultMeta.findUniqueOrThrow({ where: { userId: bob.id } });
    expect(bobMeta.recoveryConfirmedAt).toBeNull();
  });

  it("needs a session", async () => {
    signOutTestUser();
    expect(await confirmRecoveryKitSavedAction()).toEqual({ error: "Not authenticated" });
    expect(await getVaultRemindersAction()).toBeNull();
  });
});

describe("encrypted export reminder", () => {
  it("returns the latest encrypted export only, never a CSV export or another user's", async () => {
    await vaultFor(alice, true);
    signInAs(alice);
    expect((await getVaultRemindersAction())?.lastEncryptedExportAt).toBeNull();

    const older = new Date("2026-08-01T10:00:00Z");
    const newer = new Date("2026-10-01T10:00:00Z");
    await db.auditLog.createMany({
      data: [
        {
          userId: alice.id,
          action: "vault.export",
          metadata: { format: "encrypted-json" },
          createdAt: older,
        },
        {
          userId: alice.id,
          action: "vault.export",
          metadata: { format: "encrypted-json" },
          createdAt: newer,
        },
        {
          userId: alice.id,
          action: "vault.export",
          metadata: { format: "csv" },
          createdAt: new Date(),
        },
        {
          userId: bob.id,
          action: "vault.export",
          metadata: { format: "encrypted-json" },
          createdAt: new Date(),
        },
      ],
    });
    expect((await getVaultRemindersAction())?.lastEncryptedExportAt).toBe(newer.toISOString());
  });
});
