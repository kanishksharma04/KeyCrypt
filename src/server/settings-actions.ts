"use server";

import { revalidatePath } from "next/cache";
import { auth, signOut } from "@/lib/auth";
import { revokeAllSessions } from "@/lib/session-version";
import { requireRecentReauth } from "@/lib/reauth";
import { Prisma } from "@/generated/prisma/client";
import { type VaultItemType } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { VAULT_CHANGED_ERROR } from "@/lib/action-errors";
import { INVALID_INPUT, changeMasterPasswordInput } from "@/schemas/server";

// ─── Stats ─────────────────────────────────────────────────────────────────────

export interface VaultStats {
  total: number;
  favorites: number;
  folders: number;
  byType: Record<VaultItemType, number>;
  lastModified: string | null; // ISO date string
}

export async function getVaultStatsAction(): Promise<VaultStats | null> {
  const session = await auth();
  if (!session) return null;

  const userId = session.user.id;

  const [groups, favoriteCount, folderCount, lastItem] = await Promise.all([
    // Items in Trash don't count in the stats.
    db.vaultItem.groupBy({ by: ["type"], where: { userId, deletedAt: null }, _count: true }),
    db.vaultItem.count({ where: { userId, favorite: true, deletedAt: null } }),
    db.folder.count({ where: { userId } }),
    db.vaultItem.findFirst({
      where: { userId, deletedAt: null },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    }),
  ]);

  const byType: Record<VaultItemType, number> = {
    LOGIN: 0,
    SECURE_NOTE: 0,
    API_KEY: 0,
    WIFI_PASSWORD: 0,
    OTP_SECRET: 0,
    SSH_KEY: 0,
    PAYMENT_CARD: 0,
    IDENTITY: 0,
  };
  let total = 0;
  for (const g of groups) {
    byType[g.type] += g._count;
    total += g._count;
  }

  return {
    total,
    favorites: favoriteCount,
    folders: folderCount,
    byType,
    lastModified: lastItem?.updatedAt.toISOString() ?? null,
  };
}

// ─── Vault health ──────────────────────────────────────────────────────────────
// Returns ciphertext only — decryption and scoring happen entirely client-side.

export async function getLoginItemsForHealthAction(): Promise<
  | { id: string; name: string | null; ciphertext: string; iv: string; updatedAt: string }[]
  | { error: string }
> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  const items = await db.vaultItem.findMany({
    where: { userId: session.user.id, type: "LOGIN", deletedAt: null },
    select: { id: true, name: true, ciphertext: true, iv: true, updatedAt: true },
  });

  return items.map((item) => ({ ...item, updatedAt: item.updatedAt.toISOString() }));
}

// ─── Re-encryption ─────────────────────────────────────────────────────────────

export async function getAllItemsForReEncryptionAction(): Promise<
  | { id: string; type: VaultItemType; name: string | null; ciphertext: string; iv: string }[]
  | { error: string }
> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  // id + type bind each re-encrypted item to its row (AAD); the plain-text
  // name (v1 rows) moves into the new ciphertext. Includes items in Trash, so
  // they still decrypt if restored.
  const items = await db.vaultItem.findMany({
    where: { userId: session.user.id },
    select: { id: true, type: true, name: true, ciphertext: true, iv: true },
  });

  return items;
}

/** Thrown inside the transaction to roll back. */
class VaultChangedError extends Error {}

/**
 * Change the master password (crypto v2): store the SAME vault key re-wrapped
 * under a key-encryption key from the new password. Items are untouched.
 *
 * The client must prove it read the current wrapped key (it unwrapped it with
 * the current password), and the change needs a recent account-password
 * confirmation. Serializable isolation aborts if the key changed meanwhile.
 */
export async function changeMasterPasswordAction(input: {
  currentWrappedVaultKey: string;
  currentWrapIv: string;
  kdf: "argon2id";
  kdfParams: { memoryKiB: number; iterations: number; parallelism: number; hashLength: 32 };
  newSalt: string;
  newWrappedVaultKey: string;
  newWrapIv: string;
}): Promise<{ error?: string }> {
  const parsed = changeMasterPasswordInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const data = parsed.data;

  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  const userId = session.user.id;

  const reauth = await requireRecentReauth(userId);
  if (!reauth.ok) return { error: reauth.error };

  try {
    await db.$transaction(
      async (tx) => {
        const meta = await tx.vaultMeta.findUnique({
          where: { userId },
          select: { cryptoVersion: true, wrappedVaultKey: true, wrapIv: true },
        });
        if (
          !meta ||
          meta.cryptoVersion !== 2 ||
          meta.wrappedVaultKey !== data.currentWrappedVaultKey ||
          meta.wrapIv !== data.currentWrapIv
        ) {
          throw new VaultChangedError();
        }

        await tx.vaultMeta.update({
          where: { userId },
          data: {
            kdf: data.kdf,
            kdfParams: data.kdfParams,
            salt: data.newSalt,
            wrappedVaultKey: data.newWrappedVaultKey,
            wrapIv: data.newWrapIv,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  } catch (err) {
    const serializationFailure =
      err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2034";
    if (err instanceof VaultChangedError || serializationFailure) {
      return { error: VAULT_CHANGED_ERROR };
    }
    throw err;
  }

  await logAudit(userId, "vault.master_password.changed");

  revalidatePath("/vault");
  return {};
}

// ─── Sign-out all devices ─────────────────────────────────────────────────────
// JWT sessions can't be listed or deleted, so bump tokenVersion: every existing
// token fails its next version check (within 60 s) and its session ends.
// This device is signed out immediately.

export async function signOutEverywhereAction(): Promise<{ error?: string }> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  const reauth = await requireRecentReauth(session.user.id);
  if (!reauth.ok) return { error: reauth.error };

  await revokeAllSessions(session.user.id);
  await logAudit(session.user.id, "auth.sessions.revoked_all");

  // Clears this browser's session cookie and redirects (throws NEXT_REDIRECT).
  await signOut({ redirectTo: "/auth/signin" });
  return {};
}
