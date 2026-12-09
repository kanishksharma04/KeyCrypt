"use server";

import { Prisma } from "@/generated/prisma/client";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { requireRecentReauth } from "@/lib/reauth";
import { VAULT_CHANGED_ERROR } from "@/lib/action-errors";
import { commitManifest, type ManifestUpdate } from "@/server/manifest";
import {
  INVALID_INPUT,
  initManifestInput,
  recoverVaultInput,
  rotateVaultKeyInput,
  setRecoveryKeyInput,
  setupVaultInput,
  upgradeVaultInput,
} from "@/schemas/server";

/** Everything the browser needs to unlock (all opaque to the server). */
export interface VaultMetaForUnlock {
  cryptoVersion: number;
  /** "pbkdf2" | "argon2id"; validated in the browser by parseKdfConfig(). */
  kdf: string;
  kdfParams: unknown;
  salt: string;
  verificationBlob: string;
  verificationIv: string;
  wrappedVaultKey: string | null;
  wrapIv: string | null;
  recoveryWrappedKey: string | null;
  recoveryIv: string | null;
  /** ISO date the current recovery key was created, or null if there is none. */
  recoveryCreatedAt: string | null;
}

/** Create a new vault (always crypto v2). */
export async function setupVaultAction(input: {
  recoveryWrappedKey: string;
  recoveryIv: string;
  kdf: "argon2id";
  kdfParams: { memoryKiB: number; iterations: number; parallelism: number; hashLength: 32 };
  salt: string;
  wrappedVaultKey: string;
  wrapIv: string;
  verificationBlob: string;
  verificationIv: string;
}): Promise<{ error: string } | null> {
  const parsed = setupVaultInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const data = parsed.data;

  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  const userId = session.user.id;

  const existing = await db.vaultMeta.findUnique({
    where: { userId },
    select: { id: true },
  });
  if (existing) return { error: "Vault already configured" };

  await db.vaultMeta.create({
    data: {
      userId,
      cryptoVersion: 2,
      kdf: data.kdf,
      kdfParams: data.kdfParams,
      salt: data.salt,
      wrappedVaultKey: data.wrappedVaultKey,
      wrapIv: data.wrapIv,
      verificationBlob: data.verificationBlob,
      verificationIv: data.verificationIv,
      recoveryWrappedKey: data.recoveryWrappedKey,
      recoveryIv: data.recoveryIv,
      recoveryCreatedAt: new Date(),
    },
  });

  await logAudit(userId, "vault.setup", { cryptoVersion: 2 });
  await logAudit(userId, "vault.recovery.created");

  return null;
}

export async function getVaultMetaAction(): Promise<VaultMetaForUnlock | null> {
  const session = await auth();
  if (!session) return null;

  const meta = await db.vaultMeta.findUnique({
    where: { userId: session.user.id },
    select: {
      cryptoVersion: true,
      kdf: true,
      kdfParams: true,
      salt: true,
      verificationBlob: true,
      verificationIv: true,
      wrappedVaultKey: true,
      wrapIv: true,
      recoveryWrappedKey: true,
      recoveryIv: true,
      recoveryCreatedAt: true,
    },
  });

  if (!meta?.verificationBlob || !meta.verificationIv) return null;

  return {
    cryptoVersion: meta.cryptoVersion,
    kdf: meta.kdf,
    kdfParams: meta.kdfParams,
    salt: meta.salt,
    verificationBlob: meta.verificationBlob,
    verificationIv: meta.verificationIv,
    wrappedVaultKey: meta.wrappedVaultKey,
    wrapIv: meta.wrapIv,
    recoveryWrappedKey: meta.recoveryWrappedKey,
    recoveryIv: meta.recoveryIv,
    recoveryCreatedAt: meta.recoveryCreatedAt?.toISOString() ?? null,
  };
}

/** Thrown inside the transaction to roll back after writes have started. */
class VaultChangedError extends Error {}

/**
 * One-time v1 → v2 upgrade, run by the browser right after a v1 unlock: every
 * item re-encrypted under a new random vault key, which is stored wrapped.
 *
 * Like a master-password change it rewrites all key material, so it needs a
 * recent account-password confirmation (a stolen session alone must not be able
 * to replace the vault with junk), the current v1 verifier, and EXACTLY the
 * current item set (KC-18). Serializable isolation aborts on concurrent edits.
 */
export async function upgradeVaultAction(input: {
  currentVerificationBlob: string;
  currentVerificationIv: string;
  kdf: "argon2id";
  kdfParams: { memoryKiB: number; iterations: number; parallelism: number; hashLength: 32 };
  newSalt: string;
  wrappedVaultKey: string;
  wrapIv: string;
  newVerificationBlob: string;
  newVerificationIv: string;
  items: { id: string; ciphertext: string; iv: string }[];
}): Promise<{ error?: string }> {
  const parsed = upgradeVaultInput.safeParse(input);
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
          select: { cryptoVersion: true, verificationBlob: true, verificationIv: true },
        });
        if (
          !meta ||
          meta.cryptoVersion !== 1 ||
          meta.verificationBlob !== data.currentVerificationBlob ||
          meta.verificationIv !== data.currentVerificationIv
        ) {
          throw new VaultChangedError();
        }

        // Every item, Trash included (getAllItemsForReEncryptionAction lists them too).
        const existing = await tx.vaultItem.findMany({ where: { userId }, select: { id: true } });
        const submitted = new Set(data.items.map((i) => i.id));
        const exactMatch =
          submitted.size === data.items.length &&
          submitted.size === existing.length &&
          existing.every((e) => submitted.has(e.id));
        if (!exactMatch) throw new VaultChangedError();

        for (const item of data.items) {
          // The name now lives inside the ciphertext: clear the plain-text
          // column in the same transaction.
          const { count } = await tx.vaultItem.updateMany({
            where: { id: item.id, userId },
            data: { ciphertext: item.ciphertext, iv: item.iv, name: null },
          });
          if (count !== 1) throw new VaultChangedError();
        }

        await tx.vaultMeta.update({
          where: { userId },
          data: {
            cryptoVersion: 2,
            kdf: data.kdf,
            kdfParams: data.kdfParams,
            salt: data.newSalt,
            wrappedVaultKey: data.wrappedVaultKey,
            wrapIv: data.wrapIv,
            verificationBlob: data.newVerificationBlob,
            verificationIv: data.newVerificationIv,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60_000 }
    );
  } catch (err) {
    const serializationFailure =
      err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2034";
    if (err instanceof VaultChangedError || serializationFailure) {
      return { error: VAULT_CHANGED_ERROR };
    }
    throw err;
  }

  await logAudit(userId, "vault.upgraded", { cryptoVersion: 2 });
  return {};
}

// ─── Recovery kit ────────────────────────────────────────────────────────────

/** Run `work` in a Serializable transaction; map conflicts to VAULT_CHANGED_ERROR. */
async function rewriteKeyMaterial(
  work: (tx: Prisma.TransactionClient) => Promise<void>,
  { timeout }: { timeout?: number } = {}
): Promise<{ error?: string }> {
  try {
    await db.$transaction(work, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      timeout,
    });
    return {};
  } catch (err) {
    const serializationFailure =
      err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2034";
    if (err instanceof VaultChangedError || serializationFailure) {
      return { error: VAULT_CHANGED_ERROR };
    }
    throw err;
  }
}

/**
 * Create or replace the recovery kit: the vault key wrapped under a new
 * recovery-key KEK. The old recovery key stops working. The client must prove
 * it unwrapped the current master-password wrap, and the account password must
 * have been confirmed recently.
 */
export async function setRecoveryKeyAction(input: {
  currentWrappedVaultKey: string;
  currentWrapIv: string;
  recoveryWrappedKey: string;
  recoveryIv: string;
}): Promise<{ error?: string }> {
  const parsed = setRecoveryKeyInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const data = parsed.data;

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  const reauth = await requireRecentReauth(userId);
  if (!reauth.ok) return { error: reauth.error };

  const result = await rewriteKeyMaterial(async (tx) => {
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
        recoveryWrappedKey: data.recoveryWrappedKey,
        recoveryIv: data.recoveryIv,
        recoveryCreatedAt: new Date(),
        // A new key: confirmed again once the user says they saved it.
        recoveryConfirmedAt: null,
      },
    });
  });
  if (result.error) return result;

  await logAudit(userId, "vault.recovery.created");
  return {};
}

/**
 * Forgotten master password: store the vault key re-wrapped under a KEK from a
 * NEW master password. The client unwrapped the vault key with the recovery
 * key and must present the recovery wrap it used; the account password must
 * have been confirmed recently. Items are untouched; the recovery key keeps
 * working.
 */
export async function recoverVaultAction(input: {
  currentRecoveryWrappedKey: string;
  currentRecoveryIv: string;
  kdf: "argon2id";
  kdfParams: { memoryKiB: number; iterations: number; parallelism: number; hashLength: 32 };
  newSalt: string;
  newWrappedVaultKey: string;
  newWrapIv: string;
}): Promise<{ error?: string }> {
  const parsed = recoverVaultInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const data = parsed.data;

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  const reauth = await requireRecentReauth(userId);
  if (!reauth.ok) return { error: reauth.error };

  const result = await rewriteKeyMaterial(async (tx) => {
    const meta = await tx.vaultMeta.findUnique({
      where: { userId },
      select: { cryptoVersion: true, recoveryWrappedKey: true, recoveryIv: true },
    });
    if (
      !meta ||
      meta.cryptoVersion !== 2 ||
      !meta.recoveryWrappedKey ||
      meta.recoveryWrappedKey !== data.currentRecoveryWrappedKey ||
      meta.recoveryIv !== data.currentRecoveryIv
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
  });
  if (result.error) return result;

  await logAudit(userId, "vault.recovery.used");
  return {};
}

// ─── Vault-key rotation ──────────────────────────────────────────────────────

/** True when `submitted` lists exactly the ids in `existing`, each once. */
function sameIds(existing: readonly { id: string }[], submitted: readonly { id: string }[]) {
  const ids = new Set(submitted.map((s) => s.id));
  return (
    ids.size === submitted.length &&
    ids.size === existing.length &&
    existing.every((e) => ids.has(e.id))
  );
}

/**
 * Replace the vault key. The browser generated a new random key, re-encrypted
 * every item (Trash included), every folder name and the sharing private key
 * under it, and wrapped it under the master-password KEK and a NEW recovery
 * key. The old recovery key stops working, and passkey-unlock wraps (of the
 * old key) are deleted, so passkeys must be enrolled again to unlock.
 *
 * Needs a recent account-password confirmation, the current master-password
 * wrap (proof the client unwrapped it) and EXACTLY the current item and folder
 * sets; Serializable isolation aborts on concurrent edits (VAULT_CHANGED_ERROR,
 * which the client retries once). Item timestamps are kept: the content didn't change.
 */
export async function rotateVaultKeyAction(input: {
  currentWrappedVaultKey: string;
  currentWrapIv: string;
  newWrappedVaultKey: string;
  newWrapIv: string;
  newVerificationBlob: string;
  newVerificationIv: string;
  recoveryWrappedKey: string;
  recoveryIv: string;
  items: { id: string; ciphertext: string; iv: string }[];
  folders: { id: string; nameCiphertext: string; nameIv: string }[];
  sharingKey: {
    wrappedPrivateKey: string;
    privateKeyIv: string;
    signing: { wrappedSigningKey: string; signingKeyIv: string } | null;
  } | null;
  /** The vault manifest sealed under the NEW key (same contents, next counter). */
  manifest?: ManifestUpdate;
}): Promise<{ error?: string }> {
  const parsed = rotateVaultKeyInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const data = parsed.data;

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  const reauth = await requireRecentReauth(userId);
  if (!reauth.ok) return { error: reauth.error };

  let removedUnlockKeys = 0;
  const result = await rewriteKeyMaterial(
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

      const [items, folders, keyPair] = await Promise.all([
        tx.vaultItem.findMany({ where: { userId }, select: { id: true, updatedAt: true } }),
        tx.folder.findMany({ where: { userId }, select: { id: true } }),
        tx.userKeyPair.findUnique({ where: { userId }, select: { signingPublicKey: true } }),
      ]);
      if (!sameIds(items, data.items) || !sameIds(folders, data.folders)) {
        throw new VaultChangedError();
      }
      if (!!keyPair !== !!data.sharingKey) throw new VaultChangedError();
      if (keyPair && !!keyPair.signingPublicKey !== !!data.sharingKey?.signing) {
        throw new VaultChangedError();
      }

      const updatedAt = new Map(items.map((i) => [i.id, i.updatedAt]));
      for (const item of data.items) {
        const { count } = await tx.vaultItem.updateMany({
          where: { id: item.id, userId },
          // The name lives inside the new ciphertext; keep the item's timestamp.
          data: {
            ciphertext: item.ciphertext,
            iv: item.iv,
            name: null,
            updatedAt: updatedAt.get(item.id),
          },
        });
        if (count !== 1) throw new VaultChangedError();
      }
      for (const folder of data.folders) {
        const { count } = await tx.folder.updateMany({
          where: { id: folder.id, userId },
          data: { nameCiphertext: folder.nameCiphertext, nameIv: folder.nameIv },
        });
        if (count !== 1) throw new VaultChangedError();
      }
      if (data.sharingKey) {
        await tx.userKeyPair.update({
          where: { userId },
          data: {
            wrappedPrivateKey: data.sharingKey.wrappedPrivateKey,
            privateKeyIv: data.sharingKey.privateKeyIv,
            ...(data.sharingKey.signing ?? {}),
          },
        });
      }

      if (data.manifest) await commitManifest(tx, userId, data.manifest);

      // Wraps of the old key: useless now, and must not outlive it.
      removedUnlockKeys = (await tx.vaultUnlockKey.deleteMany({ where: { userId } })).count;

      await tx.vaultMeta.update({
        where: { userId },
        data: {
          wrappedVaultKey: data.newWrappedVaultKey,
          wrapIv: data.newWrapIv,
          verificationBlob: data.newVerificationBlob,
          verificationIv: data.newVerificationIv,
          recoveryWrappedKey: data.recoveryWrappedKey,
          recoveryIv: data.recoveryIv,
          recoveryCreatedAt: new Date(),
          // The new recovery key is shown once; confirmed when the user says they saved it.
          recoveryConfirmedAt: null,
        },
      });
    },
    { timeout: 60_000 }
  );
  if (result.error) return result;

  await logAudit(userId, "vault.key.rotated", {
    items: data.items.length,
    folders: data.folders.length,
    sharingKey: data.sharingKey !== null,
    passkeyUnlocksRemoved: removedUnlockKeys,
  });
  await logAudit(userId, "vault.recovery.created");
  return {};
}

// ─── Vault manifest (docs/adr/0003-vault-integrity.md) ──────────────────────

export interface StoredManifest {
  /** Null before the browser writes the first manifest. */
  ciphertext: string | null;
  iv: string | null;
  counter: number;
}

/** The stored vault manifest (ciphertext, or null before the first one) and its counter. */
export async function getVaultManifestAction(): Promise<StoredManifest | { error: string }> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const meta = await db.vaultMeta.findUnique({
    where: { userId: session.user.id },
    select: { manifestCiphertext: true, manifestIv: true, manifestCounter: true },
  });
  if (!meta) return { error: "No vault yet" };
  return {
    ciphertext: meta.manifestCiphertext,
    iv: meta.manifestIv,
    counter: meta.manifestCounter,
  };
}

export interface VaultStateRow {
  id: string;
  type: string;
  ciphertext: string;
  iv: string;
  folderId: string | null;
  favorite: boolean;
  deletedAt: string | null;
}

/**
 * Every item (Trash included) and folder id as stored, for building the first
 * manifest of a vault that has none (trust on first use).
 */
export async function getVaultStateAction(): Promise<
  { items: VaultStateRow[]; folders: string[] } | { error: string }
> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;
  const [items, folders] = await Promise.all([
    db.vaultItem.findMany({
      where: { userId },
      select: {
        id: true,
        type: true,
        ciphertext: true,
        iv: true,
        folderId: true,
        favorite: true,
        deletedAt: true,
      },
    }),
    db.folder.findMany({ where: { userId }, select: { id: true } }),
  ]);
  return {
    items: items.map((i) => ({ ...i, deletedAt: i.deletedAt?.toISOString() ?? null })),
    folders: folders.map((f) => f.id),
  };
}

/** Store the first manifest of a vault that has none, at the expected counter. */
export async function initVaultManifestAction(input: {
  ciphertext: string;
  iv: string;
  expectedCounter: number;
}): Promise<{ error?: string }> {
  const parsed = initManifestInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  // userId in WHERE; only while there is no manifest, and at the expected counter.
  const { count } = await db.vaultMeta.updateMany({
    where: { userId, manifestCiphertext: null, manifestCounter: parsed.data.expectedCounter },
    data: {
      manifestCiphertext: parsed.data.ciphertext,
      manifestIv: parsed.data.iv,
      manifestCounter: { increment: 1 },
    },
  });
  if (count === 0) return { error: VAULT_CHANGED_ERROR };
  return {};
}

// ─── Reminders (dashboard) ─────────────────────────────────────────────────

/**
 * The user ticked "I have saved my recovery key" for the key just shown (at
 * setup, or after creating a new one in Settings). Only marks a key that exists.
 */
export async function confirmRecoveryKitSavedAction(): Promise<{ error?: string }> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  // userId in WHERE: only the user's own vault.
  const { count } = await db.vaultMeta.updateMany({
    where: { userId: session.user.id, recoveryWrappedKey: { not: null } },
    data: { recoveryConfirmedAt: new Date() },
  });
  if (count === 0) return { error: "There's no recovery key to confirm." };
  return {};
}

export interface VaultReminders {
  /** "missing": no recovery key; "unconfirmed": one exists but saving it wasn't confirmed. */
  recoveryKit: "ok" | "missing" | "unconfirmed";
  /** ISO time of the last encrypted export, from the activity log (kept auditRetentionDays() days), or null. */
  lastEncryptedExportAt: string | null;
}

/** What the dashboard reminds the user about (src/lib/reminders.ts). */
export async function getVaultRemindersAction(): Promise<VaultReminders | null> {
  const session = await auth();
  if (!session) return null;
  const userId = session.user.id;
  const [meta, lastExport] = await Promise.all([
    db.vaultMeta.findUnique({
      where: { userId },
      select: { recoveryWrappedKey: true, recoveryConfirmedAt: true },
    }),
    db.auditLog.findFirst({
      where: {
        userId,
        action: "vault.export",
        metadata: { path: ["format"], equals: "encrypted-json" },
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);
  return {
    recoveryKit: !meta?.recoveryWrappedKey
      ? "missing"
      : meta.recoveryConfirmedAt
        ? "ok"
        : "unconfirmed",
    lastEncryptedExportAt: lastExport?.createdAt.toISOString() ?? null,
  };
}
