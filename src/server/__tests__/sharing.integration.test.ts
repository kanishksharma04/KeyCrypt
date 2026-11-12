import { randomUUID } from "node:crypto";
import type { VaultItemType } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  generateSharingKeyPair,
  generateVaultKey,
  openShare,
  sealShare,
  type SharingKeyPairRecord,
} from "@/lib/crypto";
import { deleteAccountAction } from "@/server/account-actions";
import {
  createSharingKeyPairAction,
  getSharingKeyPairAction,
  listItemSharesAction,
  listSharedWithMeAction,
  lookupShareRecipientAction,
  removeSharedWithMeAction,
  revokeShareAction,
  shareItemAction,
} from "@/server/sharing-actions";
import {
  createTestUser,
  grantRecentReauth,
  signInAs,
  signOutTestUser,
} from "@/test/integration/helpers";

// Read-only sharing: who may turn it on, look up recipients, share, see,
// revoke and remove. Keys are real (src/lib/crypto/sharing.ts) so the server's
// public-key validation is exercised; payloads are encrypted for real too.

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
let alice: TestUser;
let bob: TestUser;
let bobKeys: { record: SharingKeyPairRecord; privateKey: CryptoKey };

const PAYLOAD = { name: "Bank", secret: { username: "alice", password: "s3cret-Pass-123" } };

async function turnOnSharing(user: TestUser) {
  const keys = await generateSharingKeyPair(await generateVaultKey(), user.id);
  signInAs(user);
  expect(await createSharingKeyPairAction(keys.record)).toEqual({});
  return keys;
}

async function createItem(user: TestUser, type: "LOGIN" | "SECURE_NOTE" = "LOGIN") {
  return db.vaultItem.create({
    data: {
      id: randomUUID(),
      userId: user.id,
      type,
      ciphertext: "Y2lwaGVydGV4dA==",
      iv: "aXYtaXYtaXYtaXYt",
    },
    select: { id: true, type: true },
  });
}

/** What the owner's browser sends: the item sealed for the recipient's public key. */
async function shareInput(
  item: { id: string; type: VaultItemType },
  owner: TestUser,
  recipient: { id: string; publicKey: string },
  shareId: string = randomUUID()
) {
  const sealed = await sealShare(PAYLOAD, recipient.publicKey, {
    shareId,
    ownerId: owner.id,
    recipientId: recipient.id,
    type: item.type,
  });
  return { shareId, itemId: item.id, recipientId: recipient.id, type: item.type, ...sealed };
}

beforeEach(async () => {
  alice = await createTestUser({ email: "alice@test.local", name: "Alice" });
  bob = await createTestUser({ email: "bob@test.local", name: "Bob" });
  bobKeys = await turnOnSharing(bob);
  signInAs(alice);
});

describe("turning sharing on", () => {
  it("stores the public key and the encrypted private key, once, and records it", async () => {
    signInAs(bob);
    expect(await getSharingKeyPairAction()).toEqual(bobKeys.record);
    expect(
      await db.auditLog.count({ where: { userId: bob.id, action: "vault.sharing.enabled" } })
    ).toBe(1);

    // A second key pair would make existing shares unreadable: refused.
    const again = await generateSharingKeyPair(await generateVaultKey(), bob.id);
    expect(await createSharingKeyPairAction(again.record)).toEqual({
      error: "Sharing is already turned on.",
    });
    expect(await getSharingKeyPairAction()).toEqual(bobKeys.record);
  });

  it("rejects a public key that isn't a P-256 point, without echoing it", async () => {
    const keys = await generateSharingKeyPair(await generateVaultKey(), alice.id);
    const bad = { ...keys.record, publicKey: "A".repeat(124) };
    expect(await createSharingKeyPairAction(bad)).toEqual({ error: "Invalid input" });
    expect(await createSharingKeyPairAction({ ...keys.record, privateKeyIv: "x" })).toEqual({
      error: "Invalid input",
    });
    expect(await db.userKeyPair.count({ where: { userId: alice.id } })).toBe(0);
  });
});

describe("looking up a recipient", () => {
  it("returns the public key only for accounts with sharing turned on", async () => {
    expect(await lookupShareRecipientAction({ email: "BOB@test.local" })).toEqual({
      recipient: { id: bob.id, email: bob.email, publicKey: bobKeys.record.publicKey },
    });
    // The same answer for an unknown email and for an account without sharing.
    await createTestUser({ email: "carol@test.local" });
    const none = { error: "No KeyCrypt account with sharing turned on uses that email." };
    expect(await lookupShareRecipientAction({ email: "carol@test.local" })).toEqual(none);
    expect(await lookupShareRecipientAction({ email: "nobody@test.local" })).toEqual(none);
  });

  it("refuses yourself and is rate limited per user", async () => {
    signInAs(bob);
    expect(await lookupShareRecipientAction({ email: "bob@test.local" })).toEqual({
      error: "You can't share an item with yourself.",
    });
    signInAs(alice);
    for (let i = 0; i < 20; i++) await lookupShareRecipientAction({ email: "bob@test.local" });
    expect(await lookupShareRecipientAction({ email: "bob@test.local" })).toEqual({
      error: "Too many lookups. Try again later.",
    });
  });
});

describe("sharing an item", () => {
  it("A shares with B; B reads it; A sees who has it; A revokes and B loses it", async () => {
    const item = await createItem(alice);
    const input = await shareInput(item, alice, {
      id: bob.id,
      publicKey: bobKeys.record.publicKey,
    });
    expect(await shareItemAction(input)).toEqual({});
    expect(
      await db.auditLog.count({ where: { userId: alice.id, action: "vault.share.created" } })
    ).toBe(1);

    expect(await listItemSharesAction({ id: item.id })).toEqual([
      expect.objectContaining({
        id: input.shareId,
        recipientEmail: bob.email,
        recipientName: "Bob",
      }),
    ]);

    // B sees ciphertext only, and opens it in the "browser".
    signInAs(bob);
    const rows = await listSharedWithMeAction();
    if ("error" in rows) throw new Error(rows.error);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row).toMatchObject({ ownerId: alice.id, ownerEmail: alice.email, type: "LOGIN" });
    expect(JSON.stringify(row)).not.toContain("s3cret");
    expect(
      await openShare(row, bobKeys.privateKey, bobKeys.record.publicKey, {
        shareId: row.id,
        ownerId: row.ownerId,
        recipientId: bob.id,
        type: row.type,
      })
    ).toEqual(PAYLOAD);

    // B can't revoke A's share (only remove it from their own list).
    expect(await revokeShareAction({ id: input.shareId })).toEqual({ error: "Not found" });

    signInAs(alice);
    expect(await revokeShareAction({ id: input.shareId })).toEqual({});
    expect(
      await db.auditLog.count({ where: { userId: alice.id, action: "vault.share.revoked" } })
    ).toBe(1);
    signInAs(bob);
    expect(await listSharedWithMeAction()).toEqual([]);
  });

  it("sharing again replaces the recipient's copy (edits don't propagate by themselves)", async () => {
    const item = await createItem(alice);
    const recipient = { id: bob.id, publicKey: bobKeys.record.publicKey };
    const first = await shareInput(item, alice, recipient);
    const second = await shareInput(item, alice, recipient);
    expect(await shareItemAction(first)).toEqual({});
    expect(await shareItemAction(second)).toEqual({});
    const rows = await db.sharedItem.findMany({ select: { id: true } });
    expect(rows).toEqual([{ id: second.shareId }]);
  });

  it("only the owner's own live items, never to yourself or to someone without sharing", async () => {
    const recipient = { id: bob.id, publicKey: bobKeys.record.publicKey };
    // Bob's item, shared by Alice: IDOR.
    const bobsItem = await createItem(bob);
    expect(await shareItemAction(await shareInput(bobsItem, alice, recipient))).toEqual({
      error: "Item not found",
    });

    // A trashed item.
    const trashed = await createItem(alice);
    await db.vaultItem.update({ where: { id: trashed.id }, data: { deletedAt: new Date() } });
    expect(await shareItemAction(await shareInput(trashed, alice, recipient))).toEqual({
      error: "Item not found",
    });

    // To yourself.
    const item = await createItem(alice);
    const aliceKeys = await turnOnSharing(alice);
    expect(
      await shareItemAction(
        await shareInput(item, alice, { id: alice.id, publicKey: aliceKeys.record.publicKey })
      )
    ).toEqual({ error: "You can't share an item with yourself." });

    // To an account without sharing.
    const carol = await createTestUser({ email: "carol@test.local" });
    expect(
      await shareItemAction(
        await shareInput(item, alice, { id: carol.id, publicKey: bobKeys.record.publicKey })
      )
    ).toEqual({ error: "No KeyCrypt account with sharing turned on uses that email." });

    // A type that doesn't match the item.
    const mismatched = {
      ...(await shareInput(item, alice, recipient)),
      type: "SECURE_NOTE" as const,
    };
    expect(await shareItemAction(mismatched)).toEqual({ error: "Invalid input" });

    expect(await db.sharedItem.count()).toBe(0);
  });

  it("validates input without echoing it", async () => {
    const item = await createItem(alice);
    const input = await shareInput(item, alice, {
      id: bob.id,
      publicKey: bobKeys.record.publicKey,
    });
    expect(await shareItemAction({ ...input, ciphertext: "<script>alert(1)</script>" })).toEqual({
      error: "Invalid input",
    });
    expect(await shareItemAction({ ...input, shareId: "not-a-uuid" })).toEqual({
      error: "Invalid input",
    });
    expect(await shareItemAction({ ...input, ephemeralPublicKey: "A".repeat(124) })).toEqual({
      error: "Invalid input",
    });
  });

  it("nobody else can list an item's recipients", async () => {
    const item = await createItem(alice);
    await shareItemAction(
      await shareInput(item, alice, { id: bob.id, publicKey: bobKeys.record.publicKey })
    );
    signInAs(bob);
    expect(await listItemSharesAction({ id: item.id })).toEqual([]);
  });
});

describe("the recipient's side", () => {
  let shareId: string;

  beforeEach(async () => {
    const item = await createItem(alice);
    const input = await shareInput(item, alice, {
      id: bob.id,
      publicKey: bobKeys.record.publicKey,
    });
    shareId = input.shareId;
    expect(await shareItemAction(input)).toEqual({});
  });

  it("only the recipient sees it", async () => {
    const carol = await createTestUser({ email: "carol@test.local" });
    signInAs(carol);
    expect(await listSharedWithMeAction()).toEqual([]);
    signInAs(alice);
    expect(await listSharedWithMeAction()).toEqual([]);
  });

  it("the recipient can remove it from their list; nobody else can", async () => {
    expect(await removeSharedWithMeAction({ id: shareId })).toEqual({ error: "Not found" });
    signInAs(bob);
    expect(await removeSharedWithMeAction({ id: shareId })).toEqual({});
    expect(await db.sharedItem.count()).toBe(0);
  });

  it("goes away when the owner's item is deleted or either account is deleted", async () => {
    await db.vaultItem.deleteMany({ where: { userId: alice.id } });
    expect(await db.sharedItem.count()).toBe(0);

    const item = await createItem(alice);
    await shareItemAction(
      await shareInput(item, alice, { id: bob.id, publicKey: bobKeys.record.publicKey })
    );
    signInAs(bob);
    await grantRecentReauth(bob.id);
    await deleteAccountAction({ email: bob.email }).catch(() => {}); // signOut() redirects
    expect(await db.sharedItem.count()).toBe(0);
    expect(await db.userKeyPair.count({ where: { userId: bob.id } })).toBe(0);
  });

  it("signed-out callers are rejected", async () => {
    signOutTestUser();
    const notAuthed = { error: "Not authenticated" };
    expect(await getSharingKeyPairAction()).toEqual(notAuthed);
    expect(await listSharedWithMeAction()).toEqual(notAuthed);
    expect(await lookupShareRecipientAction({ email: "bob@test.local" })).toEqual(notAuthed);
    expect(await revokeShareAction({ id: shareId })).toEqual(notAuthed);
    expect(await removeSharedWithMeAction({ id: shareId })).toEqual(notAuthed);
    expect(await listItemSharesAction({ id: randomUUID() })).toEqual(notAuthed);
  });
});
