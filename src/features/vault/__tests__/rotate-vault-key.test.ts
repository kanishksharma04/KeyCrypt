import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createVerificationBlob,
  deriveKek,
  encryptItem,
  fromBase64,
  itemAad,
  deriveRecoveryKek,
  generateRecoveryKey,
  generateSalt,
  generateSharingKeyPair,
  generateVaultKey,
  parseRecoveryKey,
  toBase64,
  unwrapSharingPrivateKey,
  unwrapVaultKey,
  verifyVaultKey,
  wrapVaultKey,
  type KdfConfig,
  type SharingKeyPairRecord,
} from "@/lib/crypto";
import { VAULT_CHANGED_ERROR } from "@/lib/action-errors";
import type { VaultMetaForUnlock } from "@/server/vault-actions";
import type { FolderRow } from "@/server/folder-actions";
import { openFolderName, sealFolderName } from "../folder-payload";
import { openItem, sealItem, type ItemRef } from "../item-payload";

// The browser side of vault-key rotation, with the server replaced by fixtures
// and a capture of what rotateVaultKeyAction receives.
const server = vi.hoisted(() => ({
  meta: vi.fn(),
  items: vi.fn(),
  folders: vi.fn(),
  keyPair: vi.fn(),
  rotate: vi.fn(),
}));
vi.mock("@/server/vault-actions", () => ({
  getVaultMetaAction: () => server.meta(),
  getVaultManifestAction: async () => ({ ciphertext: null, iv: null, counter: 0 }),
  rotateVaultKeyAction: (input: unknown) => server.rotate(input),
}));
vi.mock("@/server/settings-actions", () => ({
  getAllItemsForReEncryptionAction: () => server.items(),
}));
vi.mock("@/server/folder-actions", () => ({ getFoldersAction: () => server.folders() }));
vi.mock("@/server/sharing-actions", () => ({ getSharingKeyPairAction: () => server.keyPair() }));

const { rotateVaultKey, WRONG_MASTER_PASSWORD } = await import("../rotate-vault-key");

const USER = "crotateuser00000000000001";
const MASTER = "Rotate-Master-Pass-1!";
// Small Argon2id parameters keep the test fast; the flow reads them from the meta.
const KDF: KdfConfig = {
  kdf: "argon2id",
  params: { memoryKiB: 8_192, iterations: 1, parallelism: 1, hashLength: 32 },
};

const LOGIN = { id: "3f2b8c1e-5d4a-4b6f-9e7d-1a2b3c4d5e6f", type: "LOGIN" as const };
const NOTE = { id: "8d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d", type: "SECURE_NOTE" as const };
const FOLDER_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

let fixture: {
  oldKey: CryptoKey;
  meta: VaultMetaForUnlock;
  rows: ItemRef[];
  folders: FolderRow[];
  keyPair: SharingKeyPairRecord;
  oldRecoveryText: string;
};

beforeAll(async () => {
  const salt = generateSalt();
  const kek = await deriveKek(MASTER, salt, KDF);
  const generated = await generateVaultKey();
  const wrapped = await wrapVaultKey(generated, kek);
  const oldKey = await unwrapVaultKey(wrapped, kek);
  const verifier = await createVerificationBlob(oldKey);
  const recovery = generateRecoveryKey();
  const recoveryWrapped = await wrapVaultKey(
    generated,
    await deriveRecoveryKek(recovery.bytes, USER)
  );

  const login = await sealItem(
    oldKey,
    { ...LOGIN, name: "Bank", secret: { username: "alice", password: "pw-1" } },
    USER
  );
  // An older row with its name in plain text: the rotation moves it inside the ciphertext.
  const noteSecret = { content: "door code 1234" };
  const note = await encryptItem(
    oldKey,
    noteSecret,
    itemAad({ userId: USER, itemId: NOTE.id, type: NOTE.type })
  );
  const folder = await sealFolderName(oldKey, { id: FOLDER_ID, name: "Work" }, USER);
  const { record } = await generateSharingKeyPair(oldKey, USER);

  fixture = {
    oldKey,
    meta: {
      cryptoVersion: 2,
      kdf: KDF.kdf,
      kdfParams: KDF.params,
      salt: toBase64(salt),
      verificationBlob: verifier.ciphertext,
      verificationIv: verifier.iv,
      wrappedVaultKey: wrapped.wrappedKey,
      wrapIv: wrapped.iv,
      recoveryWrappedKey: recoveryWrapped.wrappedKey,
      recoveryIv: recoveryWrapped.iv,
      recoveryCreatedAt: "2026-11-01T00:00:00.000Z",
    },
    rows: [
      { ...LOGIN, name: null, ...login },
      { ...NOTE, name: "Door", ...note },
    ],
    folders: [{ id: FOLDER_ID, ...folder } as FolderRow],
    keyPair: record,
    oldRecoveryText: recovery.text,
  };
});

afterEach(() => vi.clearAllMocks());

function serveFixture() {
  server.meta.mockResolvedValue(fixture.meta);
  server.items.mockResolvedValue(fixture.rows);
  server.folders.mockResolvedValue(fixture.folders);
  server.keyPair.mockResolvedValue(fixture.keyPair);
  server.rotate.mockResolvedValue({});
}

type Sent = {
  currentWrappedVaultKey: string;
  newWrappedVaultKey: string;
  newWrapIv: string;
  newVerificationBlob: string;
  newVerificationIv: string;
  recoveryWrappedKey: string;
  recoveryIv: string;
  items: { id: string; ciphertext: string; iv: string }[];
  folders: { id: string; nameCiphertext: string; nameIv: string }[];
  sharingKey: { wrappedPrivateKey: string; privateKeyIv: string } | null;
};

describe("rotateVaultKey", () => {
  it("re-encrypts everything under a new key; old wraps, old recovery key and old copies can't read it", async () => {
    serveFixture();
    const result = await rotateVaultKey(MASTER, USER);
    if (!result.ok) throw new Error(result.error);
    const sent = server.rotate.mock.calls[0]?.[0] as Sent;
    const newKey = result.vaultKey;
    expect(newKey.extractable).toBe(false);
    expect(sent.currentWrappedVaultKey).toBe(fixture.meta.wrappedVaultKey);

    // Every item still opens, with the same content, and the plain-text name moved inside.
    const newRows: ItemRef[] = sent.items.map((i) => ({
      ...i,
      type: fixture.rows.find((r) => r.id === i.id)!.type,
      name: null,
    }));
    expect(await Promise.all(newRows.map((r) => openItem(newKey, r, USER)))).toEqual([
      { name: "Bank", secret: { username: "alice", password: "pw-1" } },
      { name: "Door", secret: { content: "door code 1234" } },
    ]);
    expect(await openFolderName(newKey, sent.folders[0]! as FolderRow, USER)).toBe("Work");
    expect(
      await verifyVaultKey(newKey, {
        ciphertext: sent.newVerificationBlob,
        iv: sent.newVerificationIv,
      })
    ).toBe(true);

    // The old key, from the old master-password wrap, the old recovery key or an
    // old offline copy (which holds that wrap), opens none of the new ciphertext.
    for (const row of newRows) await expect(openItem(fixture.oldKey, row, USER)).rejects.toThrow();
    const oldRecoveryKek = await deriveRecoveryKek(parseRecoveryKey(fixture.oldRecoveryText), USER);
    await expect(
      unwrapVaultKey({ wrappedKey: sent.recoveryWrappedKey, iv: sent.recoveryIv }, oldRecoveryKek)
    ).rejects.toThrow();
    expect(
      await verifyVaultKey(fixture.oldKey, {
        ciphertext: sent.newVerificationBlob,
        iv: sent.newVerificationIv,
      })
    ).toBe(false);

    // The same master password unwraps the new key; so does the NEW recovery key.
    const kek = await deriveKek(MASTER, fromBase64(fixture.meta.salt), KDF);
    const fromMaster = await unwrapVaultKey(
      { wrappedKey: sent.newWrappedVaultKey, iv: sent.newWrapIv },
      kek
    );
    expect((await openItem(fromMaster, newRows[0]!, USER)).name).toBe("Bank");
    const fromRecovery = await unwrapVaultKey(
      { wrappedKey: sent.recoveryWrappedKey, iv: sent.recoveryIv },
      await deriveRecoveryKek(parseRecoveryKey(result.recoveryKeyText), USER)
    );
    expect((await openItem(fromRecovery, newRows[1]!, USER)).name).toBe("Door");

    // The sharing key pair is the same; its private key moved to the new vault key.
    const moved = { ...fixture.keyPair, ...sent.sharingKey! };
    await expect(unwrapSharingPrivateKey(moved, newKey, USER)).resolves.toBeDefined();
    await expect(unwrapSharingPrivateKey(moved, fixture.oldKey, USER)).rejects.toThrow();
  });

  it("refuses a wrong master password without calling the server", async () => {
    serveFixture();
    expect(await rotateVaultKey("not-the-password", USER)).toEqual({
      ok: false,
      error: WRONG_MASTER_PASSWORD,
    });
    expect(server.rotate).not.toHaveBeenCalled();
  });

  it("sends no sharing key when sharing is off", async () => {
    serveFixture();
    server.keyPair.mockResolvedValue(null);
    expect((await rotateVaultKey(MASTER, USER)).ok).toBe(true);
    expect((server.rotate.mock.calls[0]?.[0] as Sent).sharingKey).toBeNull();
  });

  it("retries once when the vault changed meanwhile, then gives up", async () => {
    serveFixture();
    server.rotate.mockResolvedValueOnce({ error: VAULT_CHANGED_ERROR });
    expect((await rotateVaultKey(MASTER, USER)).ok).toBe(true);
    expect(server.rotate).toHaveBeenCalledTimes(2);

    vi.clearAllMocks();
    serveFixture();
    server.rotate.mockResolvedValue({ error: VAULT_CHANGED_ERROR });
    expect(await rotateVaultKey(MASTER, USER)).toEqual({ ok: false, error: VAULT_CHANGED_ERROR });
    expect(server.rotate).toHaveBeenCalledTimes(2);
  });

  it("stops if an item can't be decrypted, rather than making it unreadable for good", async () => {
    serveFixture();
    const broken = { ...fixture.rows[0]!, ciphertext: fixture.rows[1]!.ciphertext };
    server.items.mockResolvedValue([broken, fixture.rows[1]]);
    const result = await rotateVaultKey(MASTER, USER);
    expect(result.ok).toBe(false);
    expect(server.rotate).not.toHaveBeenCalled();
  });
});
