import { describe, expect, it } from "vitest";
import {
  encodeManifest,
  encryptItem,
  fromBase64,
  generateVaultKey,
  itemHash,
  manifestAad,
  ManifestError,
  openManifest,
  sealManifest,
  toBase64,
  type VaultManifest,
} from "../index";

const USER = "cmanifestuser000000000001";
const A = "3f2b8c1e-5d4a-4b6f-9e7d-1a2b3c4d5e6f";
const B = "8d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const F = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

const MANIFEST: VaultManifest = {
  counter: 7,
  items: [
    { id: B, type: "SECURE_NOTE", hash: "h2", folderId: null, favorite: true, deletedAt: null },
    {
      id: A,
      type: "LOGIN",
      hash: "h1",
      folderId: F,
      favorite: false,
      deletedAt: "2026-11-20T00:00:00.000Z",
    },
  ],
  folders: [F],
};

describe("vault manifest", () => {
  it("round-trips under the vault key, bound to the user and the counter", async () => {
    const key = await generateVaultKey();
    const sealed = await sealManifest(key, MANIFEST, USER);
    const opened = await openManifest(key, { ...sealed, counter: 7 }, USER);
    expect(opened.counter).toBe(7);
    expect([...opened.items].sort((x, y) => (x.id < y.id ? -1 : 1))).toEqual(
      [...MANIFEST.items].sort((x, y) => (x.id < y.id ? -1 : 1))
    );
    expect(opened.folders).toEqual([F]);

    // Another counter (a rolled-back or replayed pairing), user or key: refused.
    await expect(openManifest(key, { ...sealed, counter: 6 }, USER)).rejects.toBeInstanceOf(
      ManifestError
    );
    await expect(
      openManifest(key, { ...sealed, counter: 7 }, "cotheruser000000000000001")
    ).rejects.toBeInstanceOf(ManifestError);
    await expect(
      openManifest(await generateVaultKey(), { ...sealed, counter: 7 }, USER)
    ).rejects.toBeInstanceOf(ManifestError);
    const bytes = fromBase64(sealed.ciphertext);
    bytes[3] = (bytes[3] ?? 0) ^ 1;
    await expect(
      openManifest(key, { ciphertext: toBase64(bytes), iv: sealed.iv, counter: 7 }, USER)
    ).rejects.toBeInstanceOf(ManifestError);
  });

  it("has one canonical encoding, whatever the order", () => {
    const shuffled = { ...MANIFEST, items: [...MANIFEST.items].reverse() };
    expect(JSON.stringify(encodeManifest(shuffled))).toBe(JSON.stringify(encodeManifest(MANIFEST)));
    expect(encodeManifest(MANIFEST)).toEqual([
      1,
      7,
      [
        [A, "LOGIN", "h1", F, 0, "2026-11-20T00:00:00.000Z"],
        [B, "SECURE_NOTE", "h2", null, 1, null],
      ],
      [F],
    ]);
  });

  it("refuses a well-encrypted but malformed manifest", async () => {
    const key = await generateVaultKey();
    for (const raw of [
      [2, 1, [], []],
      [1, 2, [], []],
      [1, 1, [["only-id"]], []],
      [1, 1, [[A, "LOGIN", "h", null, 2, null]], []],
      [1, 1, [], [7]],
      { counter: 1 },
    ]) {
      const sealed = await encryptItem(key, raw, manifestAad(USER, 1));
      await expect(openManifest(key, { ...sealed, counter: 1 }, USER)).rejects.toBeInstanceOf(
        ManifestError
      );
    }
    expect(() => manifestAad(USER, -1)).toThrow();
    expect(() => manifestAad("a|b", 1)).toThrow();
  });

  it("hashes an item's exact IV and ciphertext", async () => {
    const row = { iv: "AAAAAAAAAAAAAAAA", ciphertext: "Y2lwaGVydGV4dA==" };
    const h = await itemHash(row);
    expect(fromBase64(h)).toHaveLength(16);
    expect(await itemHash({ ...row })).toBe(h);
    expect(await itemHash({ ...row, iv: "BAAAAAAAAAAAAAAA" })).not.toBe(h);
    expect(await itemHash({ ...row, ciphertext: "Y2lwaGVydGV4dB==" })).not.toBe(h);
  });
});
