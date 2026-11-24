import {
  getVaultKey,
  itemHash,
  ManifestError,
  openManifest,
  sealManifest,
  type ManifestEntry,
  type VaultManifest,
} from "@/lib/crypto";
import { VAULT_CHANGED_ERROR } from "@/lib/action-errors";
import { TRASH_RETENTION_DAYS } from "@/lib/trash-retention";
import {
  getVaultManifestAction,
  getVaultStateAction,
  initVaultManifestAction,
} from "@/server/vault-actions";
import type { ManifestUpdate } from "@/server/manifest";

// Browser side of the vault manifest (docs/adr/0003-vault-integrity.md):
// load and check it on every vault load, and send the next one with every
// write. The crypto (seal, open, item hash) is in src/lib/crypto/manifest.ts.

const DAY_MS = 24 * 60 * 60 * 1000;
/** Items in Trash longer than this may be gone: the daily purge deletes them. */
export const PURGE_GRACE_MS = TRASH_RETENTION_DAYS * DAY_MS;

/** The last manifest this tab read or wrote. */
let cache: { userId: string; manifest: VaultManifest } | null = null;

const seenKey = (userId: string) => `keycrypt:manifest-counter:${userId}`;

/** The highest manifest counter this browser has seen for `userId` (0 if none). */
export function lastSeenCounter(userId: string): number {
  try {
    const value = Number(window.localStorage.getItem(seenKey(userId)));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function remember(userId: string, manifest: VaultManifest): void {
  cache = { userId, manifest };
  try {
    if (manifest.counter > lastSeenCounter(userId)) {
      window.localStorage.setItem(seenKey(userId), String(manifest.counter));
    }
  } catch {
    // Private mode or storage full: whole-vault rollback goes undetected here.
  }
}

/** Forget this tab's copy (the next write reloads it). */
export function forgetManifest(): void {
  cache = null;
}

/** Record a manifest written by another flow (key rotation). */
export const rememberManifest = remember;

export interface ItemState {
  id: string;
  type: string;
  ciphertext: string;
  iv: string;
  folderId?: string | null;
  favorite: boolean;
  deletedAt?: string | null;
}

/** The manifest entry for a stored row. `deletedAt` is the browser's own record of trashing. */
export async function entryOf(row: ItemState, deletedAt: string | null): Promise<ManifestEntry> {
  return {
    id: row.id,
    type: row.type,
    hash: await itemHash(row),
    folderId: row.folderId ?? null,
    favorite: row.favorite,
    deletedAt,
  };
}

export type LoadResult =
  | { status: "ok"; manifest: VaultManifest }
  /** The server serves a lower counter than this browser has seen. */
  | { status: "rolled-back"; served: number; seen: number }
  /** No manifest, although this browser has seen one. */
  | { status: "missing" }
  /** The stored manifest doesn't open with the vault key (changed or replaced). */
  | { status: "invalid" };

/**
 * Load and open the stored manifest. A vault without one gets its first now,
 * built from what the server serves (trust on first use), unless this browser
 * has seen one before.
 */
export async function loadManifest(userId: string, retry = true): Promise<LoadResult> {
  const key = getVaultKey();
  if (!key) throw new Error("The vault is locked.");
  const stored = await getVaultManifestAction();
  if ("error" in stored) throw new Error(stored.error);
  const seen = lastSeenCounter(userId);

  if (!stored.ciphertext || !stored.iv) {
    if (seen > 0) return { status: "missing" };
    const state = await getVaultStateAction();
    if ("error" in state) throw new Error(state.error);
    const manifest: VaultManifest = {
      counter: stored.counter + 1,
      items: await Promise.all(state.items.map((row) => entryOf(row, row.deletedAt))),
      folders: state.folders,
    };
    const sealed = await sealManifest(key, manifest, userId);
    const result = await initVaultManifestAction({ ...sealed, expectedCounter: stored.counter });
    if (result.error === VAULT_CHANGED_ERROR && retry) return loadManifest(userId, false);
    if (result.error) throw new Error(result.error);
    remember(userId, manifest);
    return { status: "ok", manifest };
  }

  if (stored.counter < seen) return { status: "rolled-back", served: stored.counter, seen };
  try {
    const manifest = await openManifest(
      key,
      { ciphertext: stored.ciphertext, iv: stored.iv, counter: stored.counter },
      userId
    );
    remember(userId, manifest);
    return { status: "ok", manifest };
  } catch (err) {
    if (err instanceof ManifestError) return { status: "invalid" };
    throw err;
  }
}

// ─── Checking what a page shows ─────────────────────────────────────────────

export type ItemField = "content" | "type" | "folder" | "favorite" | "trash";

export type IntegrityProblem =
  | { kind: "missing-item" | "unexpected-item"; id: string }
  | { kind: "changed-item"; id: string; fields: ItemField[] }
  | { kind: "missing-folder" | "unexpected-folder"; id: string }
  | { kind: "rolled-back" | "manifest-missing" | "manifest-invalid" };

/**
 * Compare what a page shows with the manifest: `scope` "active" for the vault
 * list (items not in Trash, plus the folders), "trash" for the Trash page.
 * `now` decides which trashed items the daily purge may have deleted.
 */
export async function compareWithManifest(
  manifest: VaultManifest,
  view: { scope: "active" | "trash"; items: ItemState[]; folders?: string[] },
  now = Date.now()
): Promise<IntegrityProblem[]> {
  const problems: IntegrityProblem[] = [];
  const inTrash = (e: ManifestEntry) => e.deletedAt !== null;
  const byId = new Map(manifest.items.map((e) => [e.id, e]));
  const shown = new Map(view.items.map((row) => [row.id, row]));

  for (const entry of manifest.items) {
    if (inTrash(entry) !== (view.scope === "trash")) continue;
    const row = shown.get(entry.id);
    if (!row) {
      const purged = entry.deletedAt !== null && now - Date.parse(entry.deletedAt) > PURGE_GRACE_MS;
      if (!purged) problems.push({ kind: "missing-item", id: entry.id });
      continue;
    }
    const fields: ItemField[] = [];
    if ((await itemHash(row)) !== entry.hash) fields.push("content");
    if (row.type !== entry.type) fields.push("type");
    if ((row.folderId ?? null) !== entry.folderId) fields.push("folder");
    if (row.favorite !== entry.favorite) fields.push("favorite");
    if (fields.length) problems.push({ kind: "changed-item", id: entry.id, fields });
  }
  for (const row of view.items) {
    const entry = byId.get(row.id);
    if (!entry) problems.push({ kind: "unexpected-item", id: row.id });
    else if (inTrash(entry) !== (view.scope === "trash")) {
      problems.push({ kind: "changed-item", id: row.id, fields: ["trash"] });
    }
  }
  if (view.folders) {
    const expected = new Set(manifest.folders);
    const actual = new Set(view.folders);
    for (const id of expected) if (!actual.has(id)) problems.push({ kind: "missing-folder", id });
    for (const id of actual)
      if (!expected.has(id)) problems.push({ kind: "unexpected-folder", id });
  }
  return problems;
}

/** Load the manifest and compare a page's rows with it. */
export async function checkVault(
  userId: string,
  view: { scope: "active" | "trash"; items: ItemState[]; folders?: string[] }
): Promise<IntegrityProblem[]> {
  const loaded = await loadManifest(userId);
  if (loaded.status === "rolled-back") return [{ kind: "rolled-back" }];
  if (loaded.status === "missing") return [{ kind: "manifest-missing" }];
  if (loaded.status === "invalid") return [{ kind: "manifest-invalid" }];
  return compareWithManifest(loaded.manifest, view);
}

// ─── Writing ────────────────────────────────────────────────────────────────

export type ManifestChange = (current: VaultManifest) => VaultManifest | Promise<VaultManifest>;

/**
 * Send a write with the next manifest: `change` applied to the current one,
 * sealed at counter + 1. If the vault changed meanwhile (another tab, device
 * or the extension wrote), reload the manifest and try once more. When the
 * manifest can't be loaded (missing or doesn't verify), the write goes ahead
 * without one, and the next check keeps reporting the problem.
 */
export async function writeWithManifest<R extends object>(
  userId: string,
  change: ManifestChange,
  send: (manifest: ManifestUpdate | undefined) => Promise<R>
): Promise<R> {
  const key = getVaultKey();
  if (!key) throw new Error("The vault is locked.");
  for (let attempt = 0; ; attempt++) {
    let current = cache?.userId === userId ? cache.manifest : null;
    if (!current) {
      const loaded = await loadManifest(userId);
      if (loaded.status !== "ok") return send(undefined);
      current = loaded.manifest;
    }
    const next = { ...(await change(current)), counter: current.counter + 1 };
    const sealed = await sealManifest(key, next, userId);
    const result = await send({ ...sealed, expectedCounter: current.counter });
    const error = "error" in result ? (result as { error?: string }).error : undefined;
    if (!error) {
      remember(userId, next);
      return result;
    }
    cache = null;
    if (error !== VAULT_CHANGED_ERROR || attempt > 0) return result;
  }
}

// Common changes.

export function withEntries(m: VaultManifest, entries: ManifestEntry[]): VaultManifest {
  const ids = new Set(entries.map((e) => e.id));
  return { ...m, items: [...m.items.filter((e) => !ids.has(e.id)), ...entries] };
}

export function patchEntry(
  m: VaultManifest,
  id: string,
  patch: Partial<Omit<ManifestEntry, "id">>
): VaultManifest {
  return { ...m, items: m.items.map((e) => (e.id === id ? { ...e, ...patch } : e)) };
}

export function withoutItem(m: VaultManifest, id: string): VaultManifest {
  return { ...m, items: m.items.filter((e) => e.id !== id) };
}

export function withFolder(m: VaultManifest, folderId: string): VaultManifest {
  return { ...m, folders: [...m.folders.filter((f) => f !== folderId), folderId] };
}

/** Deleting a folder leaves its items unfiled (onDelete: SetNull). */
export function withoutFolder(m: VaultManifest, folderId: string): VaultManifest {
  return {
    ...m,
    folders: m.folders.filter((f) => f !== folderId),
    items: m.items.map((e) => (e.folderId === folderId ? { ...e, folderId: null } : e)),
  };
}
