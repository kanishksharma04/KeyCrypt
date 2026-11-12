"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { requireRecentReauth } from "@/lib/reauth";
import { enrollVaultUnlockKeyInput, INVALID_INPUT, passkeyIdInput } from "@/schemas/server";

// "Unlock with passkey": the vault key wrapped under a key derived in the
// browser from a passkey's WebAuthn PRF output (src/lib/crypto/prf.ts). The
// server only stores and returns that ciphertext; it can't use it without the
// passkey. The master password always still unlocks the vault.

export interface VaultUnlockKeyRow {
  credentialId: string;
  name: string;
  wrappedKey: string;
  iv: string;
  createdAt: string;
}

/** The session user's enrolled passkeys, with their wrapped vault keys (ciphertext). */
export async function getVaultUnlockKeysAction(): Promise<VaultUnlockKeyRow[] | { error: string }> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const rows = await db.vaultUnlockKey.findMany({
    where: { userId: session.user.id },
    select: {
      credentialId: true,
      wrappedKey: true,
      iv: true,
      createdAt: true,
      authenticator: { select: { name: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({
    credentialId: r.credentialId,
    name: r.authenticator.name,
    wrappedKey: r.wrappedKey,
    iv: r.iv,
    createdAt: r.createdAt.toISOString(),
  }));
}

class StaleVaultKeyError extends Error {}

/** Enroll (or re-enroll) one of the user's passkeys to unlock the vault. */
export async function enrollVaultUnlockKeyAction(input: {
  credentialId: string;
  wrappedKey: string;
  iv: string;
  currentWrappedVaultKey: string;
  currentWrapIv: string;
}): Promise<{ error?: string }> {
  const parsed = enrollVaultUnlockKeyInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const data = parsed.data;

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  const reauth = await requireRecentReauth(userId);
  if (!reauth.ok) return { error: reauth.error };

  try {
    await db.$transaction(async (tx) => {
      // Only the user's own passkeys (userId in WHERE prevents IDOR).
      const passkey = await tx.authenticator.findFirst({
        where: { credentialID: data.credentialId, userId },
        select: { credentialID: true },
      });
      if (!passkey) throw new StaleVaultKeyError("Passkey not found");
      // The browser must have wrapped the current vault key.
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
        throw new StaleVaultKeyError("Your vault changed. Reload the page and try again.");
      }
      await tx.vaultUnlockKey.upsert({
        where: { credentialId: data.credentialId },
        create: {
          userId,
          credentialId: data.credentialId,
          wrappedKey: data.wrappedKey,
          iv: data.iv,
        },
        update: { wrappedKey: data.wrappedKey, iv: data.iv, createdAt: new Date() },
      });
    });
  } catch (err) {
    if (err instanceof StaleVaultKeyError) return { error: err.message };
    throw err;
  }

  await logAudit(userId, "vault.unlock_key.added");
  revalidatePath("/vault/settings");
  return {};
}

/** Stop using a passkey to unlock the vault: deletes its wrapped key. */
export async function removeVaultUnlockKeyAction(input: {
  credentialId: string;
}): Promise<{ error?: string }> {
  const parsed = passkeyIdInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  // userId in WHERE prevents IDOR
  const { count } = await db.vaultUnlockKey.deleteMany({
    where: { credentialId: parsed.data.credentialId, userId: session.user.id },
  });
  if (count === 0) return { error: "Not found" };

  await logAudit(session.user.id, "vault.unlock_key.removed");
  revalidatePath("/vault/settings");
  return {};
}
