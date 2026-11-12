import { afterEach, describe, expect, it, vi } from "vitest";
import { clearVaultKey, fromBase64, generateVaultKey, setVaultKey, toBase64 } from "@/lib/crypto";
import type { SharingKeyPairRecord } from "@/lib/crypto";
import type { SharedWithMeRow } from "@/server/sharing-actions";
import type { DecryptedLoginItem } from "@/types/vault";

// Browser side of sharing, with the server actions replaced by a capture.
const server = vi.hoisted(() => ({
  createKeyPair: vi.fn(),
  shareItem: vi.fn(),
}));
vi.mock("@/server/sharing-actions", () => ({
  createSharingKeyPairAction: (input: unknown) => server.createKeyPair(input),
  shareItemAction: (input: unknown) => server.shareItem(input),
}));

const { openSharedItems, sharedPayload, shareItemWith, turnOnSharing } = await import("../sharing");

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

/** Bob turns sharing on in his browser; returns the key pair record the server got. */
async function bobTurnsOnSharing(): Promise<SharingKeyPairRecord> {
  setVaultKey(await generateVaultKey());
  server.createKeyPair.mockResolvedValue({});
  expect(await turnOnSharing(BOB)).toEqual({ ok: true });
  return server.createKeyPair.mock.calls[0]?.[0] as SharingKeyPairRecord;
}

function asRow(input: Record<string, string>): SharedWithMeRow {
  return {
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

    // Alice's browser: no key pair of her own needed (the vault key set stays Bob's).
    server.shareItem.mockResolvedValue({});
    const recipient = { id: BOB, email: "bob@test.local", publicKey: bobRecord.publicKey };
    expect(await shareItemWith(LOGIN, recipient, OWNER)).toEqual({ ok: true });
    const sent = server.shareItem.mock.calls[0]?.[0] as Record<string, string>;
    expect(sent).toMatchObject({ itemId: LOGIN.id, recipientId: BOB, type: "LOGIN" });
    expect(JSON.stringify(sent)).not.toContain("current-Pass-123");

    // Bob's browser.
    const [opened] = await openSharedItems([asRow(sent)], bobRecord, BOB);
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
    server.shareItem.mockResolvedValue({});
    const recipient = { id: BOB, email: "bob@test.local", publicKey: bobRecord.publicKey };
    await shareItemWith(LOGIN, recipient, OWNER);
    const sent = server.shareItem.mock.calls[0]?.[0] as Record<string, string>;

    const bytes = fromBase64(sent.ciphertext!);
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    const tampered = asRow({ ...sent, ciphertext: toBase64(bytes) });
    const moved = { ...asRow(sent), ownerId: "cmallory000000000000000001" };

    const opened = await openSharedItems([tampered, moved, asRow(sent)], bobRecord, BOB);
    expect(opened.map((o) => o.item?.name ?? null)).toEqual([null, null, "Bank"]);
  });

  it("can't open shares without the right vault key", async () => {
    const bobRecord = await bobTurnsOnSharing();
    setVaultKey(await generateVaultKey());
    await expect(openSharedItems([], bobRecord, BOB)).rejects.toThrow();
  });
});
