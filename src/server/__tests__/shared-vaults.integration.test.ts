import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearVaultKey,
  generateSharingKeyPair,
  generateSigningKeyPair,
  generateVaultKey,
  sealShare,
  setVaultKey,
  SHARED_VAULT_KEY_TYPE,
  signShare,
  exportRawKey,
} from "@/lib/crypto";
import { db } from "@/lib/db";
import {
  createSharedVaultItemAction,
  deleteSharedVaultAction,
  deleteSharedVaultItemAction,
  getSharedVaultAction,
  listSharedVaultsAction,
  removeSharedVaultMemberAction,
  setSharedVaultRoleAction,
  updateSharedVaultItemAction,
  type SharedVaultSummary,
} from "@/server/shared-vault-actions";
import { lookupShareRecipientAction } from "@/server/sharing-actions";
import {
  addSharedVaultMember,
  createSharedVault,
  openSharedVaultItem,
  openSharedVaultKey,
  openSharedVaultName,
  sealSharedVaultItem,
  SharedVaultKeyError,
} from "@/features/vault/shared-vaults";
import { createTestUser, signInAs } from "@/test/integration/helpers";

// Shared vaults end to end: the browser module (src/features/vault/shared-vaults.ts)
// against the real server actions, as three people. Each person's vault key is
// set before acting as them, as their own browser would hold it.

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
interface Person {
  user: TestUser;
  vaultKey: CryptoKey;
}
let alice: Person; // owner
let bob: Person; // editor
let carol: Person; // viewer
let dave: Person; // not a member

async function person(email: string): Promise<Person> {
  const user = await createTestUser({ email });
  const vaultKey = await generateVaultKey();
  const enc = await generateSharingKeyPair(vaultKey, user.id);
  const sig = await generateSigningKeyPair(vaultKey, user.id);
  await db.userKeyPair.create({ data: { userId: user.id, ...enc.record, ...sig.record } });
  return { user, vaultKey };
}

function as(p: Person) {
  clearVaultKey();
  setVaultKey(p.vaultKey);
  signInAs(p.user);
}

async function vaultOf(p: Person): Promise<SharedVaultSummary> {
  as(p);
  const list = await listSharedVaultsAction();
  if ("error" in list) throw new Error(list.error);
  const v = list[0];
  if (!v) throw new Error("no shared vault");
  return v;
}

async function addItem(p: Person, name: string) {
  const v = await vaultOf(p);
  const { key } = await openSharedVaultKey(v, p.user.id);
  const id = randomUUID();
  const sealed = await sealSharedVaultItem(key, v.id, {
    id,
    type: "LOGIN",
    name,
    secret: { username: "family", password: `${name}-pw`, url: "", notes: "" },
  });
  return {
    id,
    result: await createSharedVaultItemAction({ vaultId: v.id, id, type: "LOGIN", ...sealed }),
  };
}

beforeEach(async () => {
  alice = await person("alice@test.local");
  bob = await person("bob@test.local");
  carol = await person("carol@test.local");
  dave = await person("dave@test.local");

  as(alice);
  await createSharedVault("Family", alice.user.id);
  const v = await vaultOf(alice);
  for (const [p, role] of [
    [bob, "EDITOR"],
    [carol, "VIEWER"],
  ] as const) {
    const found = await lookupShareRecipientAction({ email: p.user.email });
    if ("error" in found) throw new Error(found.error);
    expect(await addSharedVaultMember(v, alice.user.id, found.recipient, role)).toEqual({});
  }
});

describe("shared vaults", () => {
  it("members see the vault and its items, decrypted only with their own keys", async () => {
    const { result } = await addItem(bob, "Netflix");
    expect(result).toEqual({});

    for (const p of [alice, bob, carol]) {
      const v = await vaultOf(p);
      const { key } = await openSharedVaultKey(v, p.user.id);
      expect(await openSharedVaultName(key, v)).toBe("Family");
      const data = await getSharedVaultAction({ vaultId: v.id });
      if ("error" in data) throw new Error(data.error);
      expect(data.items).toHaveLength(1);
      expect(await openSharedVaultItem(key, v.id, data.items[0]!)).toMatchObject({
        name: "Netflix",
        secret: { password: "Netflix-pw" },
      });
      expect(data.members.map((m) => [m.email, m.role])).toEqual([
        ["alice@test.local", "OWNER"],
        ["bob@test.local", "EDITOR"],
        ["carol@test.local", "VIEWER"],
      ]);
    }

    // The server only has ciphertext.
    const stored = JSON.stringify(await db.sharedVaultItem.findMany());
    expect(stored).not.toContain("Netflix");
    expect(JSON.stringify(await db.sharedVault.findMany())).not.toContain("Family");
  });

  it("enforces roles: viewers read, editors change items, only the owner manages members", async () => {
    const { id } = await addItem(bob, "Router");
    const v = await vaultOf(carol);
    const { key } = await openSharedVaultKey(v, carol.user.id);
    const sealed = await sealSharedVaultItem(key, v.id, {
      id,
      type: "LOGIN",
      name: "Hacked",
      secret: {},
    });
    const viewerError = { error: "Viewers can't change this vault." };
    expect(
      await createSharedVaultItemAction({
        vaultId: v.id,
        id: randomUUID(),
        type: "LOGIN",
        ...sealed,
      })
    ).toEqual(viewerError);
    expect(
      await updateSharedVaultItemAction({ vaultId: v.id, id, type: "LOGIN", ...sealed })
    ).toEqual(viewerError);
    expect(await deleteSharedVaultItemAction({ vaultId: v.id, id })).toEqual(viewerError);
    expect(
      await setSharedVaultRoleAction({ vaultId: v.id, userId: carol.user.id, role: "EDITOR" })
    ).toEqual({ error: "Not found" });
    expect(await removeSharedVaultMemberAction({ vaultId: v.id, userId: bob.user.id })).toEqual({
      error: "Not found",
    });
    expect(await deleteSharedVaultAction({ vaultId: v.id })).toEqual({ error: "Not found" });

    // An editor changes and deletes items, but can't manage members.
    as(bob);
    expect(
      await updateSharedVaultItemAction({ vaultId: v.id, id, type: "LOGIN", ...sealed })
    ).toEqual({});
    expect(
      await setSharedVaultRoleAction({ vaultId: v.id, userId: carol.user.id, role: "EDITOR" })
    ).toEqual({ error: "Not found" });
    expect(await deleteSharedVaultItemAction({ vaultId: v.id, id })).toEqual({});

    // The owner promotes Carol; now she can add items.
    as(alice);
    expect(
      await setSharedVaultRoleAction({ vaultId: v.id, userId: carol.user.id, role: "EDITOR" })
    ).toEqual({});
    expect((await addItem(carol, "Bank")).result).toEqual({});
  });

  it("non-members get nothing, by id", async () => {
    const v = await vaultOf(alice);
    as(dave);
    expect(await listSharedVaultsAction()).toEqual([]);
    expect(await getSharedVaultAction({ vaultId: v.id })).toEqual({ error: "Not found" });
    expect(
      await createSharedVaultItemAction({
        vaultId: v.id,
        id: randomUUID(),
        type: "LOGIN",
        ciphertext: "Y2lwaGVydGV4dA==",
        iv: "aXYtaXYtaXYtaXYt",
      })
    ).toEqual({ error: "Not found" });
    expect(await deleteSharedVaultAction({ vaultId: v.id })).toEqual({ error: "Not found" });
  });

  it("a member's key not signed by the owner is refused (a key the server made up)", async () => {
    const v = await vaultOf(bob);
    // The server swaps Bob's copy for a key of its own, sealed for Bob and signed by another key.
    const fake = await generateVaultKey();
    const ctx = {
      shareId: v.id,
      ownerId: alice.user.id,
      recipientId: bob.user.id,
      type: SHARED_VAULT_KEY_TYPE,
    };
    const bobKeys = await db.userKeyPair.findUniqueOrThrow({ where: { userId: bob.user.id } });
    const sealed = await sealShare({ key: await exportRawKey(fake) }, bobKeys.publicKey, ctx);
    const attacker = await generateSigningKeyPair(await generateVaultKey(), alice.user.id);
    await db.sharedVaultMember.update({
      where: { vaultId_userId: { vaultId: v.id, userId: bob.user.id } },
      data: { ...sealed, signature: await signShare(sealed, ctx, attacker.privateKey) },
    });
    const tampered = await vaultOf(bob);
    await expect(openSharedVaultKey(tampered, bob.user.id)).rejects.toBeInstanceOf(
      SharedVaultKeyError
    );
  });

  it("members leave, the owner removes members or deletes the vault, but can't leave it", async () => {
    const v = await vaultOf(alice);
    as(carol);
    expect(await removeSharedVaultMemberAction({ vaultId: v.id, userId: carol.user.id })).toEqual(
      {}
    );
    expect(await listSharedVaultsAction()).toEqual([]);

    as(alice);
    expect(await removeSharedVaultMemberAction({ vaultId: v.id, userId: alice.user.id })).toEqual({
      error: "The owner can't leave; delete the vault instead.",
    });
    expect(await removeSharedVaultMemberAction({ vaultId: v.id, userId: bob.user.id })).toEqual({});
    expect(await deleteSharedVaultAction({ vaultId: v.id })).toEqual({});
    expect(await db.sharedVaultMember.count()).toBe(0);
    const actions = (await db.auditLog.findMany({ where: { userId: alice.user.id } })).map(
      (a) => a.action
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        "vault.shared_vault.created",
        "vault.shared_vault.member_added",
        "vault.shared_vault.member_removed",
        "vault.shared_vault.deleted",
      ])
    );
  });
});
