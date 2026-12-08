import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { VAULT_CHANGED_ERROR } from "@/lib/action-errors";

// Server side of the vault manifest (docs/adr/0003-vault-integrity.md). The
// manifest is ciphertext the server can't read or check; the server only keeps
// writes in order: a write that carries the next manifest is applied only if
// the stored counter is still the one the browser built it on.
//
// Not a "use server" module: imported by the item, folder, vault and
// extension write paths.

export interface ManifestUpdate {
  ciphertext: string;
  iv: string;
  /** The counter the browser's manifest was built on; the stored one becomes this + 1. */
  expectedCounter: number;
}

/** A failure inside a write: rolls the transaction back and becomes `{ error }`. */
export class WriteError extends Error {}

class ManifestConflict extends Error {}

export type WriteResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * Run `work` in a transaction and, when the browser sent one, store its next
 * manifest in the same transaction (Serializable), only if the stored counter
 * still equals `expectedCounter`. A conflict, or a concurrent write, answers
 * VAULT_CHANGED_ERROR; the browser reloads the manifest and retries.
 * Throw WriteError inside `work` to refuse the write (nothing is stored).
 */
export async function writeWithManifest<T>(
  userId: string,
  manifest: ManifestUpdate | undefined,
  work: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<WriteResult<T>> {
  try {
    const value = await db.$transaction(
      async (tx) => {
        const value = await work(tx);
        if (manifest) await commitManifest(tx, userId, manifest);
        return value;
      },
      manifest
        ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 }
        : undefined
    );
    return { ok: true, value };
  } catch (err) {
    if (err instanceof WriteError) return { ok: false, error: err.message };
    const serializationFailure =
      err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2034";
    if (err instanceof ManifestConflict || serializationFailure) {
      return { ok: false, error: VAULT_CHANGED_ERROR };
    }
    throw err;
  }
}

/** Store the next manifest if the counter still matches; part of a caller's transaction. */
export async function commitManifest(
  tx: Prisma.TransactionClient,
  userId: string,
  manifest: ManifestUpdate
): Promise<void> {
  // userId in WHERE, and the counter: a stale browser changes nothing.
  const { count } = await tx.vaultMeta.updateMany({
    where: { userId, manifestCounter: manifest.expectedCounter },
    data: {
      manifestCiphertext: manifest.ciphertext,
      manifestIv: manifest.iv,
      manifestCounter: { increment: 1 },
    },
  });
  if (count !== 1) throw new ManifestConflict();
}
