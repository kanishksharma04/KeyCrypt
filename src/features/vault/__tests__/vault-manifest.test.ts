// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearVaultKey,
  generateVaultKey,
  openManifest,
  sealManifest,
  setVaultKey,
  type VaultManifest,
} from "@/lib/crypto";
import { VAULT_CHANGED_ERROR } from "@/lib/action-errors";

// The browser side of the vault manifest with the server replaced by an
// in-memory store (src/features/vault/vault-manifest.ts).
const server = vi.hoisted(() => ({
  stored: { ciphertext: null as string | null, iv: null as string | null, counter: 0 },
  state: { items: [] as unknown[], folders: [] as string[] },
}));
vi.mock("@/server/vault-actions", () => ({
  getVaultManifestAction: async () => ({ ...server.stored }),
  getVaultStateAction: async () => server.state,
  initVaultManifestAction: async (m: {
    ciphertext: string;
    iv: string;
    expectedCounter: number;
  }) => {
    if (server.stored.ciphertext || server.stored.counter !== m.expectedCounter) {
      return { error: VAULT_CHANGED_ERROR };
    }
    server.stored = { ciphertext: m.ciphertext, iv: m.iv, counter: m.expectedCounter + 1 };
    return {};
  },
}));

const {
  checkVault,
  compareWithManifest,
  entryOf,
  forgetManifest,
  lastSeenCounter,
  loadManifest,
  PURGE_GRACE_MS,
  writeWithManifest,
  withEntries,
} = await import("../vault-manifest");
const { describeProblems } = await import("../vault-integrity");

// Node 26's own (unconfigured) localStorage global hides jsdom's, so give the
// page a plain in-memory Storage, as a browser would have.
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  };
}

const USER = "cmanifestuser000000000001";
const A = {
  id: "3f2b8c1e-5d4a-4b6f-9e7d-1a2b3c4d5e6f",
  type: "LOGIN",
  ciphertext: "Y2lwaGVyLWE=",
  iv: "aXYtaXYtaXYtaXYt",
  folderId: null,
  favorite: false,
};
const B = { ...A, id: "8d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d", ciphertext: "Y2lwaGVyLWI=" };
const F = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

let key: CryptoKey;

/** A store's `send`: applies the manifest if the counter matches, like the server. */
async function serverSend(
  m: { ciphertext: string; iv: string; expectedCounter: number } | undefined
) {
  if (!m) return { error: "no manifest" };
  if (m.expectedCounter !== server.stored.counter) return { error: VAULT_CHANGED_ERROR };
  server.stored = { ciphertext: m.ciphertext, iv: m.iv, counter: m.expectedCounter + 1 };
  return {};
}

beforeEach(async () => {
  key = await generateVaultKey();
  setVaultKey(key);
  server.stored = { ciphertext: null, iv: null, counter: 0 };
  server.state = { items: [{ ...A, deletedAt: null }], folders: [F] };
  vi.stubGlobal("localStorage", memoryStorage());
  forgetManifest();
});
afterEach(() => {
  clearVaultKey();
  vi.unstubAllGlobals();
});

describe("loading the manifest", () => {
  it("builds the first one from what the server serves (trust on first use), then reads it", async () => {
    const first = await loadManifest(USER);
    expect(first.status).toBe("ok");
    expect(server.stored.counter).toBe(1);
    expect(lastSeenCounter(USER)).toBe(1);
    const opened = await openManifest(
      key,
      { ciphertext: server.stored.ciphertext!, iv: server.stored.iv!, counter: 1 },
      USER
    );
    expect(opened.items).toEqual([await entryOf(A, null)]);
    expect(opened.folders).toEqual([F]);
    expect(await loadManifest(USER)).toEqual({ status: "ok", manifest: opened });
  });

  it("reports a whole-vault rollback, a removed manifest and one that doesn't verify", async () => {
    await loadManifest(USER);
    const atOne = { ...server.stored };
    await writeWithManifest(USER, (m) => m, serverSend);
    expect(server.stored.counter).toBe(2);

    server.stored = atOne; // the server serves the older state again
    expect(await loadManifest(USER)).toEqual({ status: "rolled-back", served: 1, seen: 2 });
    expect(await checkVault(USER, { scope: "active", items: [A] })).toEqual([
      { kind: "rolled-back" },
    ]);

    server.stored = { ciphertext: null, iv: null, counter: 2 };
    expect(await loadManifest(USER)).toEqual({ status: "missing" });

    server.stored = {
      ...(await sealManifest(
        await generateVaultKey(),
        { counter: 3, items: [], folders: [] },
        USER
      )),
      counter: 3,
    };
    expect(await loadManifest(USER)).toEqual({ status: "invalid" });
  });
});

describe("comparing a page with the manifest", () => {
  const manifest = async (overrides: Partial<VaultManifest> = {}): Promise<VaultManifest> => ({
    counter: 1,
    items: [await entryOf(A, null), await entryOf({ ...B, folderId: F, favorite: true }, null)],
    folders: [F],
    ...overrides,
  });

  it("is quiet when the page shows exactly what was saved", async () => {
    const m = await manifest();
    expect(
      await compareWithManifest(m, {
        scope: "active",
        items: [A, { ...B, folderId: F, favorite: true }],
        folders: [F],
      })
    ).toEqual([]);
  });

  it("finds hidden, rolled-back, re-filed, starred and unknown items, and folder changes", async () => {
    const m = await manifest();
    const problems = await compareWithManifest(m, {
      scope: "active",
      items: [
        { ...A, ciphertext: "b2xkLWE=", favorite: true }, // older ciphertext, flipped star
        { ...A, id: "11111111-1111-4111-8111-111111111111" }, // not saved by the user
      ],
      folders: ["22222222-2222-4222-8222-222222222222"],
    });
    expect(problems).toEqual([
      { kind: "changed-item", id: A.id, fields: ["content", "favorite"] },
      { kind: "missing-item", id: B.id },
      { kind: "unexpected-item", id: "11111111-1111-4111-8111-111111111111" },
      { kind: "missing-folder", id: F },
      { kind: "unexpected-folder", id: "22222222-2222-4222-8222-222222222222" },
    ]);
    expect(describeProblems(problems)).toEqual([
      "An item is missing.",
      "An item was changed outside KeyCrypt (contents, favourite).",
      "An item appeared that you didn't save.",
      "2 folders don't match.",
    ]);
  });

  it("knows the Trash: moved items, and items the daily purge may have deleted", async () => {
    const now = Date.parse("2026-12-31T00:00:00.000Z");
    const old = new Date(now - PURGE_GRACE_MS - 1000).toISOString();
    const recent = new Date(now - 1000).toISOString();
    const m = await manifest({
      items: [await entryOf(A, old), await entryOf(B, recent)],
    });
    // A was purged (allowed); B was taken out of the Trash by someone else.
    expect(await compareWithManifest(m, { scope: "trash", items: [] }, now)).toEqual([
      { kind: "missing-item", id: B.id },
    ]);
    expect(await compareWithManifest(m, { scope: "active", items: [B] }, now)).toEqual([
      { kind: "changed-item", id: B.id, fields: ["trash"] },
    ]);
  });
});

describe("writing with the manifest", () => {
  it("sends the next manifest, and retries once when another device wrote first", async () => {
    await loadManifest(USER);
    // Another device writes: the stored counter moves on.
    const other = await loadManifest(USER);
    if (other.status !== "ok") throw new Error();
    const sealed = await sealManifest(key, { ...other.manifest, counter: 2 }, USER);
    server.stored = { ...sealed, counter: 2 };

    const sent: number[] = [];
    const result = await writeWithManifest(
      USER,
      async (m) => withEntries(m, [await entryOf(B, null)]),
      async (update) => {
        sent.push(update!.expectedCounter);
        return serverSend(update);
      }
    );
    expect(result).toEqual({});
    expect(sent).toEqual([1, 2]);
    const final = await loadManifest(USER);
    if (final.status !== "ok") throw new Error();
    expect(final.manifest.counter).toBe(3);
    expect(final.manifest.items.map((e) => e.id).sort()).toEqual([A.id, B.id].sort());
  });

  it("gives up after one retry, and writes without a manifest it can't verify", async () => {
    await loadManifest(USER);
    const conflict = vi.fn(async () => ({ error: VAULT_CHANGED_ERROR }));
    expect(await writeWithManifest(USER, (m) => m, conflict)).toEqual({
      error: VAULT_CHANGED_ERROR,
    });
    expect(conflict).toHaveBeenCalledTimes(2);

    server.stored = { ciphertext: "AAAA", iv: "AAAAAAAAAAAAAAAA", counter: 5 };
    forgetManifest();
    const send = vi.fn(async () => ({}));
    await writeWithManifest(USER, (m) => m, send);
    expect(send).toHaveBeenCalledWith(undefined);
  });
});
