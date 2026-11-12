import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { removePasskeyAction } from "@/server/passkey-actions";
import {
  enrollVaultUnlockKeyAction,
  getVaultUnlockKeysAction,
  removeVaultUnlockKeyAction,
} from "@/server/vault-unlock-key-actions";
import {
  clearTestCookies,
  createTestUser,
  grantRecentReauth,
  signInAs,
} from "@/test/integration/helpers";

// "Unlock with passkey": the server only stores the vault key wrapped under the
// passkey's PRF-derived KEK. These tests cover who may store or remove it.

const WRAPPED_VAULT_KEY =
  "d3JhcHBlZC12YXVsdC1rZXktZm9yLXRlc3RzLTAxMjM0NTY3ODlhYmNkZWZnaGlqa2xtbm9w";
const WRAP_IV = "aXYtaXYtaXYtaXYt";
const PRF_WRAPPED = "cHJmLXdyYXBwZWQtdmF1bHQta2V5LWZvci10ZXN0cy0wMTIzNDU2Nzg5YWJjZGVmZ2hpamtsbW4";
const PRF_IV = "cHJmLWl2LWl2LWl2";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
let alice: TestUser;
const CREDENTIAL = "YWxpY2UtcGFzc2tleS0x";

async function withVaultAndPasskey(user: TestUser, credentialId: string) {
  await db.vaultMeta.create({
    data: {
      userId: user.id,
      cryptoVersion: 2,
      kdf: "argon2id",
      kdfParams: { memoryKiB: 65536, iterations: 3, parallelism: 1, hashLength: 32 },
      salt: "c2FsdHNhbHRzYWx0c2FsdA==",
      verificationBlob: "dmVyaWZpZXI=",
      verificationIv: WRAP_IV,
      wrappedVaultKey: WRAPPED_VAULT_KEY.slice(0, 64),
      wrapIv: WRAP_IV,
    },
  });
  await db.authenticator.create({
    data: {
      credentialID: credentialId,
      userId: user.id,
      providerAccountId: credentialId,
      credentialPublicKey: "cHVibGljLWtleQ",
      counter: 0,
      credentialDeviceType: "multiDevice",
      credentialBackedUp: true,
      name: "Laptop",
    },
  });
}

const enrollInput = (credentialId = CREDENTIAL) => ({
  credentialId,
  wrappedKey: PRF_WRAPPED.slice(0, 64),
  iv: PRF_IV,
  currentWrappedVaultKey: WRAPPED_VAULT_KEY.slice(0, 64),
  currentWrapIv: WRAP_IV,
});

beforeEach(async () => {
  alice = await createTestUser({ email: "alice@test.local" });
  await withVaultAndPasskey(alice, CREDENTIAL);
  signInAs(alice);
});

describe("enrolling a passkey to unlock the vault", () => {
  it("needs a recent account-password confirmation", async () => {
    expect(await enrollVaultUnlockKeyAction(enrollInput())).toEqual({
      error: expect.stringMatching(/confirm/i),
    });
    expect(await db.vaultUnlockKey.count()).toBe(0);
  });

  it("stores the wrapped key (ciphertext only) and lists it; records the event", async () => {
    await grantRecentReauth(alice.id);
    expect(await enrollVaultUnlockKeyAction(enrollInput())).toEqual({});
    expect(await getVaultUnlockKeysAction()).toEqual([
      expect.objectContaining({
        credentialId: CREDENTIAL,
        name: "Laptop",
        wrappedKey: PRF_WRAPPED.slice(0, 64),
        iv: PRF_IV,
      }),
    ]);
    expect(
      await db.auditLog.count({ where: { userId: alice.id, action: "vault.unlock_key.added" } })
    ).toBe(1);
  });

  it("refuses a passkey that isn't the user's own", async () => {
    const bob = await createTestUser({ email: "bob@test.local" });
    await withVaultAndPasskey(bob, "Ym9iLXBhc3NrZXk");
    await grantRecentReauth(alice.id);
    expect(await enrollVaultUnlockKeyAction(enrollInput("Ym9iLXBhc3NrZXk"))).toEqual({
      error: "Passkey not found",
    });
    expect(await db.vaultUnlockKey.count()).toBe(0);
  });

  it("refuses a key wrapped from an out-of-date vault key", async () => {
    await grantRecentReauth(alice.id);
    const stale = { ...enrollInput(), currentWrappedVaultKey: PRF_WRAPPED.slice(0, 64) };
    expect(await enrollVaultUnlockKeyAction(stale)).toEqual({
      error: "Your vault changed. Reload the page and try again.",
    });
    expect(await db.vaultUnlockKey.count()).toBe(0);
  });

  it("validates input without echoing it", async () => {
    await grantRecentReauth(alice.id);
    expect(
      await enrollVaultUnlockKeyAction({
        ...enrollInput(),
        wrappedKey: "<script>alert(1)</script>",
      })
    ).toEqual({ error: "Invalid input" });
  });
});

describe("stopping a passkey from unlocking the vault", () => {
  beforeEach(async () => {
    await grantRecentReauth(alice.id);
    await enrollVaultUnlockKeyAction(enrollInput());
    clearTestCookies();
  });

  it("only the owner can remove it", async () => {
    const bob = await createTestUser({ email: "bob@test.local" });
    signInAs(bob);
    expect(await removeVaultUnlockKeyAction({ credentialId: CREDENTIAL })).toEqual({
      error: "Not found",
    });
    expect(await db.vaultUnlockKey.count()).toBe(1);

    signInAs(alice);
    expect(await removeVaultUnlockKeyAction({ credentialId: CREDENTIAL })).toEqual({});
    expect(await db.vaultUnlockKey.count()).toBe(0);
    expect(await db.auditLog.count({ where: { action: "vault.unlock_key.removed" } })).toBe(1);
  });

  it("goes away with the passkey", async () => {
    await grantRecentReauth(alice.id);
    expect(await removePasskeyAction({ credentialId: CREDENTIAL })).toEqual({});
    expect(await db.vaultUnlockKey.count()).toBe(0);
  });

  it("signed-out callers are rejected", async () => {
    const { signOutTestUser } = await import("@/test/integration/helpers");
    signOutTestUser();
    expect(await getVaultUnlockKeysAction()).toEqual({ error: "Not authenticated" });
    expect(await removeVaultUnlockKeyAction({ credentialId: CREDENTIAL })).toEqual({
      error: "Not authenticated",
    });
  });
});
