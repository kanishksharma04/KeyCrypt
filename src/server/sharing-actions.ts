"use server";

import { revalidatePath } from "next/cache";
import { Prisma, type VaultItemType } from "@prisma/client";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { rateLimiters } from "@/lib/rate-limit";
import { byEmail } from "@/lib/user-email";
import { isValidSharingPublicKey } from "@/lib/crypto";
import {
  INVALID_INPUT,
  itemIdInput,
  MAX_SHARES_PER_ITEM,
  shareIdInput,
  shareItemInput,
  shareRecipientLookupInput,
  sharingKeyPairInput,
} from "@/schemas/server";

// Read-only sharing (src/lib/crypto/sharing.ts). Everything here is ciphertext
// or public keys: the server never sees a shared item's contents or anyone's
// sharing private key. Owner-side queries are scoped by ownerId, recipient-side
// ones by recipientId, both from the session (never from input).

export interface SharingKeyPairRow {
  publicKey: string;
  wrappedPrivateKey: string;
  privateKeyIv: string;
}

export interface ShareRecipient {
  id: string;
  email: string;
  publicKey: string;
}

export interface ItemShareRow {
  id: string;
  recipientEmail: string;
  recipientName: string | null;
  createdAt: string;
}

export interface SharedWithMeRow {
  id: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string | null;
  type: VaultItemType;
  ciphertext: string;
  iv: string;
  ephemeralPublicKey: string;
  wrappedKey: string;
  wrapIv: string;
  createdAt: string;
}

class TooManySharesError extends Error {}

const NO_RECIPIENT = "No KeyCrypt account with sharing turned on uses that email.";

/** The session user's sharing key pair (public key + encrypted private key), or null. */
export async function getSharingKeyPairAction(): Promise<
  SharingKeyPairRow | null | { error: string }
> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  return db.userKeyPair.findUnique({
    where: { userId: session.user.id },
    select: { publicKey: true, wrappedPrivateKey: true, privateKeyIv: true },
  });
}

/** Turn sharing on: store the key pair generated in the browser. Never replaces one. */
export async function createSharingKeyPairAction(input: SharingKeyPairRow): Promise<{
  error?: string;
}> {
  const parsed = sharingKeyPairInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  if (!(await isValidSharingPublicKey(parsed.data.publicKey))) return { error: INVALID_INPUT };

  // Replacing a key pair would make every share already sent to this user
  // unreadable (and would let a stolen session swap in an attacker's key).
  try {
    await db.userKeyPair.create({ data: { userId, ...parsed.data } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: "Sharing is already turned on." };
    }
    throw err;
  }

  await logAudit(userId, "vault.sharing.enabled");
  revalidatePath("/vault/settings");
  revalidatePath("/vault/shared");
  return {};
}

/**
 * Who to share with: returns the account's public key only if it has turned
 * sharing on. Rate limited per user; the same answer for "no such account" and
 * "sharing not turned on".
 */
export async function lookupShareRecipientAction(input: {
  email: string;
}): Promise<{ recipient: ShareRecipient } | { error: string }> {
  const parsed = shareRecipientLookupInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  if (await rateLimiters.shareLookup(userId)) {
    return { error: "Too many lookups. Try again later." };
  }

  const user = await db.user.findFirst({
    ...byEmail(parsed.data.email),
    select: { id: true, email: true, sharingKeyPair: { select: { publicKey: true } } },
  });
  if (user?.id === userId) return { error: "You can't share an item with yourself." };
  if (!user?.sharingKeyPair) return { error: NO_RECIPIENT };

  return {
    recipient: { id: user.id, email: user.email, publicKey: user.sharingKeyPair.publicKey },
  };
}

/**
 * Share one of the user's items with a recipient. Sharing the same item with
 * the same person again replaces the earlier copy (that's how an edit reaches
 * them).
 */
export async function shareItemAction(input: {
  shareId: string;
  itemId: string;
  recipientId: string;
  type: VaultItemType;
  ciphertext: string;
  iv: string;
  ephemeralPublicKey: string;
  wrappedKey: string;
  wrapIv: string;
}): Promise<{ error?: string }> {
  const parsed = shareItemInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const data = parsed.data;

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const ownerId = session.user.id;

  if (data.recipientId === ownerId) return { error: "You can't share an item with yourself." };
  if (!(await isValidSharingPublicKey(data.ephemeralPublicKey))) return { error: INVALID_INPUT };

  // ownerId in WHERE: only the user's own, live items (prevents IDOR).
  const item = await db.vaultItem.findFirst({
    where: { id: data.itemId, userId: ownerId, deletedAt: null },
    select: { id: true, type: true, _count: { select: { shares: true } } },
  });
  if (!item) return { error: "Item not found" };
  if (item.type !== data.type) return { error: INVALID_INPUT };

  const recipient = await db.userKeyPair.findUnique({
    where: { userId: data.recipientId },
    select: { userId: true },
  });
  if (!recipient) return { error: NO_RECIPIENT };

  const sealed = {
    ciphertext: data.ciphertext,
    iv: data.iv,
    ephemeralPublicKey: data.ephemeralPublicKey,
    wrappedKey: data.wrappedKey,
    wrapIv: data.wrapIv,
  };

  try {
    await db.$transaction(async (tx) => {
      const replaced = await tx.sharedItem.deleteMany({
        where: { itemId: item.id, recipientId: data.recipientId, ownerId },
      });
      if (replaced.count === 0 && item._count.shares >= MAX_SHARES_PER_ITEM) {
        throw new TooManySharesError();
      }
      await tx.sharedItem.create({
        data: {
          id: data.shareId,
          ownerId,
          recipientId: data.recipientId,
          itemId: item.id,
          type: item.type,
          ...sealed,
        },
      });
    });
  } catch (err) {
    if (err instanceof TooManySharesError) {
      return { error: `An item can be shared with at most ${MAX_SHARES_PER_ITEM} people.` };
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: INVALID_INPUT }; // share id already used
    }
    throw err;
  }

  // Only in the owner's log: logAudit records this request's IP and browser,
  // which are the owner's and mustn't appear in the recipient's activity.
  await logAudit(ownerId, "vault.share.created", { type: item.type });
  revalidatePath("/vault/shared");
  return {};
}

/** Who an item of the user's is shared with. */
export async function listItemSharesAction(input: {
  id: string;
}): Promise<ItemShareRow[] | { error: string }> {
  const parsed = itemIdInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  const rows = await db.sharedItem.findMany({
    where: { itemId: parsed.data.id, ownerId: session.user.id },
    select: { id: true, createdAt: true, recipient: { select: { email: true, name: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({
    id: r.id,
    recipientEmail: r.recipient.email,
    recipientName: r.recipient.name,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Owner: stop sharing (deletes the recipient's copy). */
export async function revokeShareAction(input: { id: string }): Promise<{ error?: string }> {
  const parsed = shareIdInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  // ownerId in WHERE prevents IDOR
  const share = await db.sharedItem.findFirst({
    where: { id: parsed.data.id, ownerId: session.user.id },
    select: { id: true, type: true, recipientId: true },
  });
  if (!share) return { error: "Not found" };
  await db.sharedItem.deleteMany({ where: { id: share.id, ownerId: session.user.id } });

  await logAudit(session.user.id, "vault.share.revoked", { type: share.type });
  revalidatePath("/vault/shared");
  return {};
}

/** Items other users have shared with the session user (ciphertext only). */
export async function listSharedWithMeAction(): Promise<SharedWithMeRow[] | { error: string }> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  const rows = await db.sharedItem.findMany({
    where: { recipientId: session.user.id },
    select: {
      id: true,
      ownerId: true,
      type: true,
      ciphertext: true,
      iv: true,
      ephemeralPublicKey: true,
      wrappedKey: true,
      wrapIv: true,
      createdAt: true,
      owner: { select: { email: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(({ owner, createdAt, ...r }) => ({
    ...r,
    ownerEmail: owner.email,
    ownerName: owner.name,
    createdAt: createdAt.toISOString(),
  }));
}

/** Recipient: remove an item someone shared with you from your list. */
export async function removeSharedWithMeAction(input: { id: string }): Promise<{
  error?: string;
}> {
  const parsed = shareIdInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  // recipientId in WHERE prevents IDOR
  const { count } = await db.sharedItem.deleteMany({
    where: { id: parsed.data.id, recipientId: session.user.id },
  });
  if (count === 0) return { error: "Not found" };

  await logAudit(session.user.id, "vault.share.removed");
  revalidatePath("/vault/shared");
  return {};
}
