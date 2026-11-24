import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearVaultKey,
  generateItemId,
  generateSharingKeyPair,
  generateSigningKeyPair,
  toBase64,
  unwrapSharingPrivateKey,
  unwrapSigningPrivateKey,
} from "@/lib/crypto";
import { db } from "@/lib/db";
import { REAUTH_REQUIRED_ERROR, VAULT_CHANGED_ERROR } from "@/lib/action-errors";
import {
  rotateVaultKeyAction,
  setupVaultAction,
  type VaultMetaForUnlock,
} from "@/server/vault-actions";
import { checkRecoveryKey, createVaultKeys, unlockVault } from "@/features/vault/vault-crypto";
import { rotateVaultKey } from "@/features/vault/rotate-vault-key";
import { openFolderName, sealFolderName } from "@/features/vault/folder-payload";
import { openItem, sealItem } from "@/features/vault/item-payload";
import {
  clearTestCookies,
  createTestUser,
  grantRecentReauth,
  signInAs,
} from "@/test/integration/helpers";

// Fast KDFs for tests; all other crypto is real, and the browser flow calls the
// real server actions.
vi.mock("@/lib/crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/crypto")>();
  const { FAST_TEST_KDF } = await import("@/test/fast-kdf");
  return {
    ...actual,
    deriveKek: (pw: string, salt: Uint8Array<ArrayBuffer>) =>
      actual.deriveKek(pw, salt, FAST_TEST_KDF),
  };
});

const MASTER = "Rotate-Master-Pass-1!";
const CREDENTIAL = "Y3JlZGVudGlhbC1pZA";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
let alice: TestUser;
let oldRecoveryKey: string;
let oldKey: CryptoKey;
let itemIds: string[];

async function meta(userId = alice.id): Promise<VaultMetaForUnlock> {
  const m = await db.vaultMeta.findUniqueOrThrow({ where: { userId } });
  return {
    cryptoVersion: m.cryptoVersion,
    kdf: m.kdf,
    kdfParams: m.kdfParams,
    salt: m.salt,
    verificationBlob: m.verificationBlob!,
    verificationIv: m.verificationIv!,
    wrappedVaultKey: m.wrappedVaultKey,
    wrapIv: m.wrapIv,
    recoveryWrappedKey: m.recoveryWrappedKey,
    recoveryIv: m.recoveryIv,
    recoveryCreatedAt: m.recoveryCreatedAt?.toISOString() ?? null,
  };
}

/** A vault with two items (one in the Trash), a folder, sharing on and a passkey unlock. */
async function vaultFor(user: TestUser): Promise<{ recoveryKeyText: string; vaultKey: CryptoKey }> {
  signInAs(user);
  const created = await createVaultKeys(MASTER, user.id);
  expect(await setupVaultAction(created.setup)).toBeNull();
  for (const [name, deletedAt] of [
    ["Bank", null],
    ["Old router", new Date("2026-11-20T00:00:00Z")],
  ] as const) {
    const id = generateItemId();
    const sealed = await sealItem(
      created.vaultKey,
      { id, type: "LOGIN", name, secret: { password: `${name}-pw` } },
      user.id
    );
    await db.vaultItem.create({
      data: {
        id,
        userId: user.id,
        type: "LOGIN",
        name: null,
        ...sealed,
        deletedAt,
        updatedAt: new Date("2026-11-01T00:00:00Z"),
      },
    });
  }
  return created;
}

beforeEach(async () => {
  clearVaultKey();
  alice = await createTestUser({ email: "alice@test.local" });
  const created = await vaultFor(alice);
  oldRecoveryKey = created.recoveryKeyText;
  oldKey = created.vaultKey;
  itemIds = (await db.vaultItem.findMany({ where: { userId: alice.id } })).map((i) => i.id);

  const folderId = generateItemId(); // a UUID v4, like folder ids
  await db.folder.create({
    data: {
      id: folderId,
      userId: alice.id,
      ...(await sealFolderName(oldKey, { id: folderId, name: "Work" }, alice.id)),
    },
  });
  const { record } = await generateSharingKeyPair(oldKey, alice.id);
  const { record: signing } = await generateSigningKeyPair(oldKey, alice.id);
  await db.userKeyPair.create({ data: { userId: alice.id, ...record, ...signing } });
  await db.authenticator.create({
    data: {
      credentialID: CREDENTIAL,
      userId: alice.id,
      providerAccountId: CREDENTIAL,
      credentialPublicKey: "cHVibGljLWtleQ",
      counter: 0,
      credentialDeviceType: "multiDevice",
      credentialBackedUp: true,
      name: "Laptop",
    },
  });
  await db.vaultUnlockKey.create({
    data: {
      userId: alice.id,
      credentialId: CREDENTIAL,
      wrappedKey: "A".repeat(64),
      iv: "A".repeat(16),
    },
  });
  await db.vaultMeta.update({
    where: { userId: alice.id },
    data: { recoveryConfirmedAt: new Date() },
  });
  signInAs(alice);
  await grantRecentReauth(alice.id);
});

describe("rotating the vault key", () => {
  it("re-encrypts every item, folder and the sharing key; old recovery key and wraps stop working", async () => {
    const before = await db.vaultItem.findMany({
      where: { userId: alice.id },
      orderBy: { id: "asc" },
    });

    const result = await rotateVaultKey(MASTER, alice.id);
    if (!result.ok) throw new Error(result.error);

    // The same master password unlocks, and every item (Trash included) opens with the new key.
    const unlocked = await unlockVault(MASTER, await meta());
    if (unlocked.status !== "unlocked") throw new Error(unlocked.status);
    const after = await db.vaultItem.findMany({
      where: { userId: alice.id },
      orderBy: { id: "asc" },
    });
    expect(after.map((i) => i.id)).toEqual(before.map((i) => i.id));
    const opened = await Promise.all(after.map((r) => openItem(unlocked.vaultKey, r, alice.id)));
    expect(opened.map((o) => o.name).sort()).toEqual(["Bank", "Old router"]);
    for (const [i, row] of after.entries()) {
      expect(row.ciphertext).not.toBe(before[i]!.ciphertext);
      // Content unchanged, so its timestamp and Trash state are kept.
      expect(row.updatedAt).toEqual(before[i]!.updatedAt);
      expect(row.deletedAt).toEqual(before[i]!.deletedAt);
      // The old key (old wrap, old recovery key, old offline copies) can't read it.
      await expect(openItem(oldKey, row, alice.id)).rejects.toThrow();
    }

    const folder = await db.folder.findFirstOrThrow({ where: { userId: alice.id } });
    expect(await openFolderName(unlocked.vaultKey, folder, alice.id)).toBe("Work");
    const keyPair = await db.userKeyPair.findUniqueOrThrow({ where: { userId: alice.id } });
    await expect(
      unwrapSharingPrivateKey(keyPair, unlocked.vaultKey, alice.id)
    ).resolves.toBeDefined();
    const signingRecord = {
      signingPublicKey: keyPair.signingPublicKey!,
      wrappedSigningKey: keyPair.wrappedSigningKey!,
      signingKeyIv: keyPair.signingKeyIv!,
    };
    await expect(
      unwrapSigningPrivateKey(signingRecord, unlocked.vaultKey, alice.id)
    ).resolves.toBeDefined();
    await expect(unwrapSigningPrivateKey(signingRecord, oldKey, alice.id)).rejects.toThrow();

    // Recovery: the old key no longer works, the new one does, and must be confirmed again.
    expect((await checkRecoveryKey(oldRecoveryKey, await meta(), alice.id)).ok).toBe(false);
    expect(await checkRecoveryKey(result.recoveryKeyText, await meta(), alice.id)).toEqual({
      ok: true,
    });
    const m = await db.vaultMeta.findUniqueOrThrow({ where: { userId: alice.id } });
    expect(m.recoveryConfirmedAt).toBeNull();

    // Passkey-unlock wraps of the old key are gone; the passkey itself stays.
    expect(await db.vaultUnlockKey.count({ where: { userId: alice.id } })).toBe(0);
    expect(await db.authenticator.count({ where: { userId: alice.id } })).toBe(1);

    const audit = await db.auditLog.findFirstOrThrow({
      where: { userId: alice.id, action: "vault.key.rotated" },
    });
    expect(audit.metadata).toEqual({
      items: 2,
      folders: 1,
      sharingKey: true,
      passkeyUnlocksRemoved: 1,
    });
  });
});

describe("rotateVaultKeyAction", () => {
  const b64 = (bytes: number, fill = 7) => toBase64(new Uint8Array(bytes).fill(fill));

  type SharingKeyInput = {
    wrappedPrivateKey: string;
    privateKeyIv: string;
    signing: { wrappedSigningKey: string; signingKeyIv: string } | null;
  } | null;

  async function input(overrides: Record<string, unknown> = {}) {
    const m = await meta();
    const folders = await db.folder.findMany({ where: { userId: alice.id } });
    return {
      currentWrappedVaultKey: m.wrappedVaultKey!,
      currentWrapIv: m.wrapIv!,
      newWrappedVaultKey: b64(48),
      newWrapIv: b64(12),
      newVerificationBlob: b64(40),
      newVerificationIv: b64(12),
      recoveryWrappedKey: b64(48, 8),
      recoveryIv: b64(12, 8),
      items: itemIds.map((id) => ({ id, ciphertext: b64(40), iv: b64(12) })),
      folders: folders.map((f) => ({ id: f.id, nameCiphertext: b64(30), nameIv: b64(12) })),
      sharingKey: {
        wrappedPrivateKey: b64(154),
        privateKeyIv: b64(12),
        signing: { wrappedSigningKey: b64(154, 9), signingKeyIv: b64(12, 9) },
      } as SharingKeyInput,
      ...overrides,
    };
  }

  it("needs a recent account-password confirmation", async () => {
    clearTestCookies();
    expect(await rotateVaultKeyAction(await input())).toEqual({ error: REAUTH_REQUIRED_ERROR });
  });

  it("refuses invalid input without echoing it", async () => {
    expect(await rotateVaultKeyAction(await input({ newWrapIv: "not base64!" }))).toEqual({
      error: "Invalid input",
    });
  });

  it("requires exactly the current items, folders, sharing key and wrapped key", async () => {
    const bob = await createTestUser({ email: "bob@test.local" });
    await vaultFor(bob);
    const bobItem = await db.vaultItem.findFirstOrThrow({ where: { userId: bob.id } });
    signInAs(alice);
    await grantRecentReauth(alice.id);
    const base = await input();

    for (const overrides of [
      { items: base.items.slice(1) }, // one missing
      { items: [...base.items, { ...base.items[0]!, id: bobItem.id }] }, // someone else's
      { items: [base.items[0]!, base.items[0]!] }, // duplicate
      { folders: [] },
      { sharingKey: null },
      { sharingKey: { ...base.sharingKey!, signing: null } },
      { currentWrappedVaultKey: b64(48, 1) },
    ]) {
      expect(await rotateVaultKeyAction({ ...base, ...overrides })).toEqual({
        error: VAULT_CHANGED_ERROR,
      });
    }
    // Nothing changed, for Alice or Bob.
    const m = await db.vaultMeta.findUniqueOrThrow({ where: { userId: alice.id } });
    expect(m.wrappedVaultKey).toBe(base.currentWrappedVaultKey);
    expect(await db.vaultUnlockKey.count({ where: { userId: alice.id } })).toBe(1);
    expect((await db.vaultItem.findUniqueOrThrow({ where: { id: bobItem.id } })).ciphertext).toBe(
      bobItem.ciphertext
    );

    // The exact set is accepted.
    expect(await rotateVaultKeyAction(base)).toEqual({});
  });
});
