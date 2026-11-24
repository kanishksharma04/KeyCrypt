import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearVaultKey,
  fromBase64,
  generateSharingKeyPair,
  generateSigningKeyPair,
  generateVaultKey,
  setVaultKey,
  toBase64,
} from "@/lib/crypto";
import type { SharingKeyPairRecord, SigningKeyRecord } from "@/lib/crypto";
import type { SharedWithMeRow } from "@/server/sharing-actions";
import type { DecryptedLoginItem } from "@/types/vault";

// Browser side of sharing, with the server actions replaced by a capture.
const server = vi.hoisted(() => ({
  createKeyPair: vi.fn(),
  shareItem: vi.fn(),
  getKeyPair: vi.fn(),
  addSigningKey: vi.fn(),
}));
vi.mock("@/server/sharing-actions", () => ({
  createSharingKeyPairAction: (input: unknown) => server.createKeyPair(input),
  shareItemAction: (input: unknown) => server.shareItem(input),
  getSharingKeyPairAction: () => server.getKeyPair(),
  addSigningKeyAction: (input: unknown) => server.addSigningKey(input),
}));

const { openSharedItems, sharedPayload, shareItemWith, turnOnSharing, SHARING_OFF_ERROR } =
  await import("../sharing");

const OWNER = "cowner00000000000000000001";
const BOB = "cbob0000000000000000000001";

const LOGIN: DecryptedLoginItem = {
  id: "0b6c0a59-3d0c-4d7e-9d4a-1f1b2a3c4d5e",
  type: "LOGIN",
  name: "Bank",
  favorite: true,
  folderId: null,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  secret: {
    username: "alice",
    password: "current-Pass-123",
    url: "https://bank.example",
    notes: "",
    passwordHistory: [{ password: "old-Pass-123", changedAt: "2026-10-01T00:00:00.000Z" }],
  },
};

afterEach(() => {
  clearVaultKey();
  vi.clearAllMocks();
});

type FullRecord = SharingKeyPairRecord & SigningKeyRecord;

/** Bob turns sharing on in his browser; returns the record the server got and his vault key. */
async function bobTurnsOnSharing(): Promise<FullRecord> {
  bobVaultKey = await generateVaultKey();
  setVaultKey(bobVaultKey);
  server.createKeyPair.mockResolvedValue({});
  expect(await turnOnSharing(BOB)).toEqual({ ok: true });
  return server.createKeyPair.mock.calls[0]?.[0] as FullRecord;
}

let bobVaultKey: CryptoKey;
let alice: FullRecord;

/** Alice's browser: her own vault key and key pairs (the server returns her record). */
async function asAlice(withSigningKey = true) {
  const vaultKey = await generateVaultKey();
  setVaultKey(vaultKey);
  const enc = await generateSharingKeyPair(vaultKey, OWNER);
  const sig = await generateSigningKeyPair(vaultKey, OWNER);
  alice = { ...enc.record, ...sig.record };
  const stored = withSigningKey
    ? alice
    : { ...enc.record, signingPublicKey: null, wrappedSigningKey: null, signingKeyIv: null };
  server.getKeyPair.mockResolvedValue(stored);
}

function asRow(input: Record<string, string>): SharedWithMeRow {
  return {
    signature: input.signature ?? null,
    ownerPublicKey: alice.publicKey,
    ownerSigningPublicKey: alice.signingPublicKey,
    id: input.shareId!,
    ownerId: OWNER,
    ownerEmail: "alice@test.local",
    ownerName: "Alice",
    type: "LOGIN",
    ciphertext: input.ciphertext!,
    iv: input.iv!,
    ephemeralPublicKey: input.ephemeralPublicKey!,
    wrappedKey: input.wrappedKey!,
    wrapIv: input.wrapIv!,
    createdAt: "2026-11-12T19:00:00.000Z",
  };
}

describe("sharedPayload", () => {
  it("leaves out a login's password history", () => {
    const payload = sharedPayload(LOGIN);
    expect(payload.name).toBe("Bank");
    expect(payload.secret).not.toHaveProperty("passwordHistory");
    expect(payload.secret).toMatchObject({ username: "alice", password: "current-Pass-123" });
    expect(JSON.stringify(payload)).not.toContain("old-Pass-123");
  });
});

describe("turning sharing on", () => {
  it("needs an unlocked vault", async () => {
    expect(await turnOnSharing(BOB)).toEqual({ ok: false, error: "Unlock your vault first." });
    expect(server.createKeyPair).not.toHaveBeenCalled();
  });
});

describe("sharing and opening", () => {
  it("the owner seals for the recipient's key; the recipient opens a read-only copy", async () => {
    const bobRecord = await bobTurnsOnSharing();

    // Alice's browser: she signs with her own signing key.
    await asAlice();
    server.shareItem.mockResolvedValue({});
    const recipient = {
      id: BOB,
      email: "bob@test.local",
      publicKey: bobRecord.publicKey,
      signingPublicKey: bobRecord.signingPublicKey,
    };
    expect(await shareItemWith(LOGIN, recipient, OWNER)).toEqual({ ok: true });
    const sent = server.shareItem.mock.calls[0]?.[0] as Record<string, string>;
    expect(sent).toMatchObject({ itemId: LOGIN.id, recipientId: BOB, type: "LOGIN" });
    expect(fromBase64(sent.signature!)).toHaveLength(64);
    expect(JSON.stringify(sent)).not.toContain("current-Pass-123");

    // Bob's browser.
    setVaultKey(bobVaultKey);
    const [opened] = await openSharedItems([asRow(sent)], bobRecord, BOB);
    expect(opened?.sender).toEqual({
      status: "verified",
      fingerprint: expect.stringMatching(/^([0-9A-F]{4} ){15}[0-9A-F]{4}$/),
    });
    expect(opened?.item).toMatchObject({
      id: sent.shareId,
      type: "LOGIN",
      name: "Bank",
      favorite: false,
      secret: { username: "alice", password: "current-Pass-123", passwordHistory: [] },
    });
  });

  it("a tampered or misaddressed share shows as unreadable instead of failing the list", async () => {
    const bobRecord = await bobTurnsOnSharing();
    await asAlice();
    server.shareItem.mockResolvedValue({});
    const recipient = {
      id: BOB,
      email: "bob@test.local",
      publicKey: bobRecord.publicKey,
      signingPublicKey: null,
    };
    await shareItemWith(LOGIN, recipient, OWNER);
    const sent = server.shareItem.mock.calls[0]?.[0] as Record<string, string>;
    setVaultKey(bobVaultKey);

    const bytes = fromBase64(sent.ciphertext!);
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    const tampered = asRow({ ...sent, ciphertext: toBase64(bytes) });
    const moved = { ...asRow(sent), ownerId: "cmallory000000000000000001" };

    const unsigned = asRow({ ...sent, signature: "" });
    const opened = await openSharedItems([tampered, moved, asRow(sent), unsigned], bobRecord, BOB);
    expect(opened.map((o) => o.item?.name ?? null)).toEqual([null, null, "Bank", "Bank"]);
    expect(opened.map((o) => o.sender.status)).toEqual([
      "invalid",
      "invalid",
      "verified",
      "unsigned",
    ]);
  });

  it("an owner whose key pair predates signing gets a signing key first; without sharing, no share", async () => {
    const bobRecord = await bobTurnsOnSharing();
    const recipient = {
      id: BOB,
      email: "bob@test.local",
      publicKey: bobRecord.publicKey,
      signingPublicKey: bobRecord.signingPublicKey,
    };
    await asAlice(false);
    server.addSigningKey.mockImplementation(async (record: SigningKeyRecord) => {
      server.getKeyPair.mockResolvedValue({ ...alice, ...record });
      return {};
    });
    server.shareItem.mockResolvedValue({});
    expect(await shareItemWith(LOGIN, recipient, OWNER)).toEqual({ ok: true });
    expect(server.addSigningKey).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    server.getKeyPair.mockResolvedValue(null);
    expect(await shareItemWith(LOGIN, recipient, OWNER)).toEqual({
      ok: false,
      error: SHARING_OFF_ERROR,
    });
    expect(server.shareItem).not.toHaveBeenCalled();
  });

  it("can't open shares without the right vault key", async () => {
    const bobRecord = await bobTurnsOnSharing();
    setVaultKey(await generateVaultKey());
    await expect(openSharedItems([], bobRecord, BOB)).rejects.toThrow();
  });
});
