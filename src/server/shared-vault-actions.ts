"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { type SharedVaultRole, type VaultItemType } from "@/generated/prisma/enums";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { SHARED_VAULT_KEY_TYPE, isValidSharingPublicKey, verifyShareSignature } from "@/lib/crypto";
import {
  INVALID_INPUT,
  MAX_SHARED_VAULT_ITEMS,
  MAX_SHARED_VAULT_MEMBERS,
  addSharedVaultMemberInput,
  createSharedVaultInput,
  setSharedVaultRoleInput,
  sharedVaultIdInput,
  sharedVaultItemIdInput,
  sharedVaultItemInput,
  sharedVaultMemberInput,
} from "@/schemas/server";

// Shared vaults (families; docs/adr/0005-shared-vaults-and-emergency-access.md).
// Everything here is ciphertext, public keys and signatures: the server never
// sees a shared vault's key, name or items. Every query is scoped by the
// session user's membership of the vault; non-members get "Not found". Roles:
// owner (members, roles, delete), editor (items), viewer (read).

const NOT_FOUND = "Not found";
const NEEDS_SHARING = "Turn on sharing in Settings first.";
const PATH = "/vault/families";

export interface SealedMemberKey {
  ciphertext: string;
  iv: string;
  ephemeralPublicKey: string;
  wrappedKey: string;
  wrapIv: string;
  signature: string;
}

export interface SharedVaultSummary {
  id: string;
  nameCiphertext: string;
  nameIv: string;
  role: SharedVaultRole;
  ownerId: string;
  ownerEmail: string;
  ownerName: string | null;
  /** The owner's public keys: to verify the signature on this member's key, and the fingerprint. */
  ownerPublicKey: string | null;
  ownerSigningPublicKey: string | null;
  myKey: SealedMemberKey;
  memberCount: number;
  itemCount: number;
}

export interface SharedVaultMemberRow {
  userId: string;
  email: string;
  name: string | null;
  role: SharedVaultRole;
  publicKey: string | null;
  signingPublicKey: string | null;
}

export interface SharedVaultItemRow {
  id: string;
  type: VaultItemType;
  ciphertext: string;
  iv: string;
  createdAt: string;
  updatedAt: string;
}

const KEY_FIELDS = {
  ciphertext: true,
  iv: true,
  ephemeralPublicKey: true,
  wrappedKey: true,
  wrapIv: true,
  signature: true,
} as const;

/** The session user's role in a vault, or null if they aren't a member. */
async function roleIn(vaultId: string, userId: string): Promise<SharedVaultRole | null> {
  const member = await db.sharedVaultMember.findUnique({
    where: { vaultId_userId: { vaultId, userId } },
    select: { role: true },
  });
  return member?.role ?? null;
}

const canEdit = (role: SharedVaultRole | null) => role === "OWNER" || role === "EDITOR";

/** The owner's signing key, and a check that their signature covers this member's sealed key. */
async function ownerSigned(
  vaultId: string,
  ownerId: string,
  memberId: string,
  sealed: SealedMemberKey
): Promise<boolean> {
  const keys = await db.userKeyPair.findUnique({
    where: { userId: ownerId },
    select: { signingPublicKey: true },
  });
  if (!keys?.signingPublicKey) return false;
  return verifyShareSignature(
    sealed,
    { shareId: vaultId, ownerId, recipientId: memberId, type: SHARED_VAULT_KEY_TYPE },
    sealed.signature,
    keys.signingPublicKey
  );
}

/** The shared vaults the session user belongs to, with their own sealed key for each. */
export async function listSharedVaultsAction(): Promise<SharedVaultSummary[] | { error: string }> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  const rows = await db.sharedVaultMember.findMany({
    where: { userId: session.user.id },
    select: {
      role: true,
      ...KEY_FIELDS,
      vault: {
        select: {
          id: true,
          nameCiphertext: true,
          nameIv: true,
          ownerId: true,
          owner: {
            select: {
              email: true,
              name: true,
              sharingKeyPair: { select: { publicKey: true, signingPublicKey: true } },
            },
          },
          _count: { select: { members: true, items: true } },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(({ vault, role, ...myKey }) => ({
    id: vault.id,
    nameCiphertext: vault.nameCiphertext,
    nameIv: vault.nameIv,
    role,
    ownerId: vault.ownerId,
    ownerEmail: vault.owner.email,
    ownerName: vault.owner.name,
    ownerPublicKey: vault.owner.sharingKeyPair?.publicKey ?? null,
    ownerSigningPublicKey: vault.owner.sharingKeyPair?.signingPublicKey ?? null,
    myKey,
    memberCount: vault._count.members,
    itemCount: vault._count.items,
  }));
}

/** Create a shared vault, with the owner as its first member. Needs sharing on (both keys). */
export async function createSharedVaultAction(input: {
  vaultId: string;
  nameCiphertext: string;
  nameIv: string;
  ownerKey: SealedMemberKey;
}): Promise<{ error?: string }> {
  const parsed = createSharedVaultInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const { vaultId, nameCiphertext, nameIv, ownerKey } = parsed.data;

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  if (!(await ownerSigned(vaultId, userId, userId, ownerKey))) return { error: NEEDS_SHARING };
  if (!(await isValidSharingPublicKey(ownerKey.ephemeralPublicKey)))
    return { error: INVALID_INPUT };

  try {
    await db.sharedVault.create({
      data: {
        id: vaultId,
        ownerId: userId,
        nameCiphertext,
        nameIv,
        members: { create: { userId, role: "OWNER", ...ownerKey } },
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: INVALID_INPUT }; // id already used
    }
    throw err;
  }
  await logAudit(userId, "vault.shared_vault.created");
  revalidatePath(PATH);
  return {};
}

/** A vault's items (ciphertext) and members, for a member. */
export async function getSharedVaultAction(input: { vaultId: string }): Promise<
  | {
      role: SharedVaultRole;
      items: SharedVaultItemRow[];
      members: SharedVaultMemberRow[];
    }
  | { error: string }
> {
  const parsed = sharedVaultIdInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const { vaultId } = parsed.data;

  const role = await roleIn(vaultId, session.user.id);
  if (!role) return { error: NOT_FOUND };

  const [items, members] = await Promise.all([
    db.sharedVaultItem.findMany({
      where: { vaultId },
      select: {
        id: true,
        type: true,
        ciphertext: true,
        iv: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    db.sharedVaultMember.findMany({
      where: { vaultId },
      select: {
        role: true,
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            sharingKeyPair: { select: { publicKey: true, signingPublicKey: true } },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  return {
    role,
    items: items.map((i) => ({
      ...i,
      createdAt: i.createdAt.toISOString(),
      updatedAt: i.updatedAt.toISOString(),
    })),
    members: members.map(({ role, user }) => ({
      userId: user.id,
      email: user.email,
      name: user.name,
      role,
      publicKey: user.sharingKeyPair?.publicKey ?? null,
      signingPublicKey: user.sharingKeyPair?.signingPublicKey ?? null,
    })),
  };
}

/** Owner: add someone (who has sharing on), with the vault key sealed for them and signed. */
export async function addSharedVaultMemberAction(
  input: {
    vaultId: string;
    userId: string;
    role: "EDITOR" | "VIEWER";
  } & SealedMemberKey
): Promise<{ error?: string }> {
  const parsed = addSharedVaultMemberInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const ownerId = session.user.id;
  const { vaultId, userId, role, ...sealed } = parsed.data;

  if ((await roleIn(vaultId, ownerId)) !== "OWNER") return { error: NOT_FOUND };
  if (userId === ownerId) return { error: "You're already in this vault." };
  const recipient = await db.userKeyPair.findUnique({
    where: { userId },
    select: { userId: true },
  });
  if (!recipient) return { error: "No KeyCrypt account with sharing turned on uses that email." };
  if (!(await isValidSharingPublicKey(sealed.ephemeralPublicKey))) return { error: INVALID_INPUT };
  if (!(await ownerSigned(vaultId, ownerId, userId, sealed))) return { error: INVALID_INPUT };
  if ((await db.sharedVaultMember.count({ where: { vaultId } })) >= MAX_SHARED_VAULT_MEMBERS) {
    return { error: `A shared vault can have at most ${MAX_SHARED_VAULT_MEMBERS} members.` };
  }

  try {
    await db.sharedVaultMember.create({ data: { vaultId, userId, role, ...sealed } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: "They're already a member." };
    }
    throw err;
  }
  await logAudit(ownerId, "vault.shared_vault.member_added", { role });
  revalidatePath(PATH);
  return {};
}

/** Owner: make a member an editor or a viewer. */
export async function setSharedVaultRoleAction(input: {
  vaultId: string;
  userId: string;
  role: "EDITOR" | "VIEWER";
}): Promise<{ error?: string }> {
  const parsed = setSharedVaultRoleInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const { vaultId, userId, role } = parsed.data;

  if ((await roleIn(vaultId, session.user.id)) !== "OWNER") return { error: NOT_FOUND };
  // vaultId in WHERE, and never the owner's own row.
  const { count } = await db.sharedVaultMember.updateMany({
    where: { vaultId, userId, role: { not: "OWNER" } },
    data: { role },
  });
  if (count === 0) return { error: NOT_FOUND };
  await logAudit(session.user.id, "vault.shared_vault.role_changed", { role });
  revalidatePath(PATH);
  return {};
}

/** Owner removes a member, or a member leaves. The owner can't leave (delete the vault instead). */
export async function removeSharedVaultMemberAction(input: {
  vaultId: string;
  userId: string;
}): Promise<{ error?: string }> {
  const parsed = sharedVaultMemberInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const { vaultId, userId } = parsed.data;

  const myRole = await roleIn(vaultId, session.user.id);
  const self = userId === session.user.id;
  if (!myRole || (!self && myRole !== "OWNER")) return { error: NOT_FOUND };
  if (self && myRole === "OWNER")
    return { error: "The owner can't leave; delete the vault instead." };

  const { count } = await db.sharedVaultMember.deleteMany({
    where: { vaultId, userId, role: { not: "OWNER" } },
  });
  if (count === 0) return { error: NOT_FOUND };
  await logAudit(
    session.user.id,
    self ? "vault.shared_vault.left" : "vault.shared_vault.member_removed"
  );
  revalidatePath(PATH);
  return {};
}

/** Owner: delete the vault, its items and every member's copy of its key. */
export async function deleteSharedVaultAction(input: {
  vaultId: string;
}): Promise<{ error?: string }> {
  const parsed = sharedVaultIdInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  // ownerId in WHERE prevents IDOR.
  const { count } = await db.sharedVault.deleteMany({
    where: { id: parsed.data.vaultId, ownerId: session.user.id },
  });
  if (count === 0) return { error: NOT_FOUND };
  await logAudit(session.user.id, "vault.shared_vault.deleted");
  revalidatePath(PATH);
  return {};
}

/** Owner or editor: add an item (sealed in the browser under the shared vault key). */
export async function createSharedVaultItemAction(input: {
  vaultId: string;
  id: string;
  type: VaultItemType;
  ciphertext: string;
  iv: string;
}): Promise<{ error?: string }> {
  const parsed = sharedVaultItemInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const { vaultId, ...item } = parsed.data;

  const role = await roleIn(vaultId, session.user.id);
  if (!role) return { error: NOT_FOUND };
  if (!canEdit(role)) return { error: "Viewers can't change this vault." };
  if ((await db.sharedVaultItem.count({ where: { vaultId } })) >= MAX_SHARED_VAULT_ITEMS) {
    return { error: `A shared vault can hold at most ${MAX_SHARED_VAULT_ITEMS} items.` };
  }
  try {
    await db.sharedVaultItem.create({
      data: { ...item, vaultId, createdById: session.user.id, updatedById: session.user.id },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: INVALID_INPUT };
    }
    throw err;
  }
  await logAudit(session.user.id, "vault.shared_vault.item_created", { type: item.type });
  revalidatePath(PATH);
  return {};
}

/** Owner or editor: store an item's new ciphertext (same id and type). */
export async function updateSharedVaultItemAction(input: {
  vaultId: string;
  id: string;
  type: VaultItemType;
  ciphertext: string;
  iv: string;
}): Promise<{ error?: string }> {
  const parsed = sharedVaultItemInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const { vaultId, id, type, ciphertext, iv } = parsed.data;

  const role = await roleIn(vaultId, session.user.id);
  if (!role) return { error: NOT_FOUND };
  if (!canEdit(role)) return { error: "Viewers can't change this vault." };
  // vaultId and type in WHERE: only this vault's item, and the type is bound into the AAD.
  const { count } = await db.sharedVaultItem.updateMany({
    where: { id, vaultId, type },
    data: { ciphertext, iv, updatedById: session.user.id },
  });
  if (count === 0) return { error: NOT_FOUND };
  revalidatePath(PATH);
  return {};
}

/** Owner or editor: delete an item. */
export async function deleteSharedVaultItemAction(input: {
  vaultId: string;
  id: string;
}): Promise<{ error?: string }> {
  const parsed = sharedVaultItemIdInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const { vaultId, id } = parsed.data;

  const role = await roleIn(vaultId, session.user.id);
  if (!role) return { error: NOT_FOUND };
  if (!canEdit(role)) return { error: "Viewers can't change this vault." };
  const { count } = await db.sharedVaultItem.deleteMany({ where: { id, vaultId } });
  if (count === 0) return { error: NOT_FOUND };
  await logAudit(session.user.id, "vault.shared_vault.item_deleted");
  revalidatePath(PATH);
  return {};
}
