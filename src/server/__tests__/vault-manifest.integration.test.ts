import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearVaultKey, generateItemId, setVaultKey } from "@/lib/crypto";
import { db } from "@/lib/db";
import { VAULT_CHANGED_ERROR } from "@/lib/action-errors";
import {
  setupVaultAction,
  getVaultManifestAction,
  initVaultManifestAction,
} from "@/server/vault-actions";
import { createVaultItemAction, updateVaultItemAction } from "@/server/vault-item-actions";
import { createVaultKeys } from "@/features/vault/vault-crypto";
import { sealItem } from "@/features/vault/item-payload";
import { sealFolderName } from "@/features/vault/folder-payload";
import { rotateVaultKey } from "@/features/vault/rotate-vault-key";
import { checkVault, forgetManifest, loadManifest } from "@/features/vault/vault-manifest";
import {
  createFolder,
  createItem,
  deleteFolder,
  moveItemToFolder,
  purgeItem,
  restoreItem,
  saveItemsBatch,
  setFavorite,
  trashItem,
  updateItem,
} from "@/features/vault/vault-writes";
import { createTestUser, grantRecentReauth, signInAs } from "@/test/integration/helpers";

// The vault manifest end to end: the browser modules call the real server
// actions, and the "server" then tampers with rows directly in the database
// (docs/adr/0003-vault-integrity.md).

vi.mock("@/lib/crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/crypto")>();
  const { FAST_TEST_KDF } = await import("@/test/fast-kdf");
  return {
    ...actual,
    deriveKek: (pw: string, salt: Uint8Array<ArrayBuffer>) =>
      actual.deriveKek(pw, salt, FAST_TEST_KDF),
  };
});

const MASTER = "Manifest-Master-Pass-1!";
type TestUser = Awaited<ReturnType<typeof createTestUser>>;
let alice: TestUser;
let key: CryptoKey;

async function newItem(name: string) {
  const id = generateItemId();
  const sealed = await sealItem(
    key,
    { id, type: "LOGIN", name, secret: { password: name } },
    alice.id
  );
  const result = await createItem(alice.id, { id, type: "LOGIN", ...sealed });
  expect(result).toEqual({ id });
  return id;
}

/** What the vault page and the Trash page would check. */
async function check() {
  const rows = (await db.vaultItem.findMany({ where: { userId: alice.id } })).map(
    ({ deletedAt, ...row }) => ({ ...row, deletedAt: deletedAt?.toISOString() ?? null })
  );
  const folders = (await db.folder.findMany({ where: { userId: alice.id } })).map((f) => f.id);
  forgetManifest();
  return [
    ...(await checkVault(alice.id, {
      scope: "active",
      items: rows.filter((r) => !r.deletedAt),
      folders,
    })),
    ...(await checkVault(alice.id, { scope: "trash", items: rows.filter((r) => r.deletedAt) })),
  ];
}

beforeEach(async () => {
  clearVaultKey();
  forgetManifest();
  alice = await createTestUser({ email: "alice@test.local" });
  signInAs(alice);
  const created = await createVaultKeys(MASTER, alice.id);
  expect(await setupVaultAction(created.setup)).toBeNull();
  key = created.vaultKey;
  setVaultKey(key);
});

describe("every write keeps the manifest current", () => {
  it("create, edit, star, file, trash, restore, purge, folders and import", async () => {
    const a = await newItem("Bank");
    const b = await newItem("Mail");
    expect((await getVaultManifestAction()) as { counter: number }).toMatchObject({ counter: 3 });

    const edited = await sealItem(
      key,
      { id: a, type: "LOGIN", name: "Bank", secret: { password: "new" } },
      alice.id
    );
    expect(await updateItem(alice.id, { id: a, type: "LOGIN", ...edited })).toEqual({});
    expect(await setFavorite(alice.id, a, true)).toEqual({});
    const folderId = generateItemId();
    expect(
      await createFolder(alice.id, {
        id: folderId,
        ...(await sealFolderName(key, { id: folderId, name: "Work" }, alice.id)),
      })
    ).toEqual({ id: folderId });
    expect(await moveItemToFolder(alice.id, b, folderId)).toEqual({});
    expect(await trashItem(alice.id, a)).toEqual({});
    expect(await check()).toEqual([]);
    expect(await restoreItem(alice.id, a)).toEqual({});
    expect(await trashItem(alice.id, a)).toEqual({});
    expect(await purgeItem(alice.id, a)).toEqual({});
    expect(await deleteFolder(alice.id, folderId)).toEqual({}); // b becomes unfiled

    const c = generateItemId();
    const sealedC = await sealItem(
      key,
      { id: c, type: "SECURE_NOTE", name: "Imported", secret: { content: "x" } },
      alice.id
    );
    expect(
      await saveItemsBatch(alice.id, [{ id: c, type: "SECURE_NOTE", ...sealedC, favorite: true }])
    ).toEqual({ count: 1 });

    expect(await check()).toEqual([]);
  });

  it("key rotation re-seals the manifest under the new key", async () => {
    await newItem("Bank");
    await grantRecentReauth(alice.id);
    const rotated = await rotateVaultKey(MASTER, alice.id);
    if (!rotated.ok) throw new Error(rotated.error);
    setVaultKey(rotated.vaultKey);
    key = rotated.vaultKey;
    expect(await check()).toEqual([]);
  });
});

describe("tampering is detected", () => {
  let a: string;
  let b: string;
  beforeEach(async () => {
    a = await newItem("Bank");
    b = await newItem("Mail");
    expect(await check()).toEqual([]);
  });

  it("a hidden item", async () => {
    await db.vaultItem.delete({ where: { id: b } });
    expect(await check()).toEqual([{ kind: "missing-item", id: b }]);
  });

  it("an item rolled back to an older ciphertext", async () => {
    const before = await db.vaultItem.findUniqueOrThrow({ where: { id: a } });
    const edited = await sealItem(
      key,
      { id: a, type: "LOGIN", name: "Bank", secret: { password: "rotated-2026" } },
      alice.id
    );
    expect(await updateItem(alice.id, { id: a, type: "LOGIN", ...edited })).toEqual({});
    await db.vaultItem.update({
      where: { id: a },
      data: { ciphertext: before.ciphertext, iv: before.iv },
    });
    expect(await check()).toEqual([{ kind: "changed-item", id: a, fields: ["content"] }]);
  });

  it("a flipped favourite, and an item moved out of the Trash", async () => {
    await db.vaultItem.update({ where: { id: a }, data: { favorite: true } });
    await trashItem(alice.id, b);
    await db.vaultItem.update({ where: { id: b }, data: { deletedAt: null } });
    expect(await check()).toEqual([
      { kind: "changed-item", id: a, fields: ["favorite"] },
      { kind: "changed-item", id: b, fields: ["trash"] },
      { kind: "missing-item", id: b },
    ]);
  });
});

describe("the server keeps writes in order", () => {
  it("refuses a write built on an old counter, and stores nothing", async () => {
    await newItem("Bank");
    const stored = (await getVaultManifestAction()) as {
      ciphertext: string;
      iv: string;
      counter: number;
    };
    const id = generateItemId();
    const sealed = await sealItem(key, { id, type: "LOGIN", name: "Late", secret: {} }, alice.id);
    const stale = {
      ciphertext: stored.ciphertext,
      iv: stored.iv,
      expectedCounter: stored.counter - 1,
    };
    expect(await createVaultItemAction({ id, type: "LOGIN", ...sealed, manifest: stale })).toEqual({
      error: VAULT_CHANGED_ERROR,
    });
    expect(await db.vaultItem.count({ where: { id } })).toBe(0);
    expect(((await getVaultManifestAction()) as { counter: number }).counter).toBe(stored.counter);
  });

  it("a refused write leaves the manifest as it was", async () => {
    await newItem("Bank");
    const stored = (await getVaultManifestAction()) as {
      ciphertext: string;
      iv: string;
      counter: number;
    };
    const result = await updateVaultItemAction({
      id: generateItemId(), // no such item
      ciphertext: stored.ciphertext.slice(0, 40),
      iv: stored.iv,
      manifest: { ciphertext: "AAAA", iv: stored.iv, expectedCounter: stored.counter },
    });
    expect(result).toEqual({ error: "Item not found" });
    expect(await getVaultManifestAction()).toEqual(stored);
  });

  it("stores a first manifest only once, and each user's own", async () => {
    expect((await loadManifest(alice.id)).status).toBe("ok");
    expect(
      await initVaultManifestAction({
        ciphertext: "AAAA",
        iv: "AAAAAAAAAAAAAAAA",
        expectedCounter: 1,
      })
    ).toEqual({
      error: VAULT_CHANGED_ERROR,
    });
    const bob = await createTestUser({ email: "bob@test.local" });
    signInAs(bob);
    expect(await getVaultManifestAction()).toEqual({ error: "No vault yet" });
    signInAs(alice);
    expect(((await getVaultManifestAction()) as { counter: number }).counter).toBe(1);
  });
});
