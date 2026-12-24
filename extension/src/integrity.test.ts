import { describe, expect, it } from "vitest";
import {
  generateVaultKey,
  itemHash,
  sealManifest,
  type ManifestEntry,
  type VaultManifest,
} from "keycrypt/crypto";
import {
  checkIntegrity,
  compareServedRows,
  describeIntegrity,
  needsWarning,
  type IntegrityResult,
  type ServedRow,
} from "./integrity";

const USER = "user-1";

function row(id: string, type: string, ciphertext = `ct-${id}`): ServedRow {
  return { id, type, ciphertext, iv: `iv-${id}` };
}

async function entry(r: ServedRow, extra: Partial<ManifestEntry> = {}): Promise<ManifestEntry> {
  return {
    id: r.id,
    type: r.type,
    hash: await itemHash(r),
    folderId: null,
    favorite: false,
    deletedAt: null,
    ...extra,
  };
}

async function setup() {
  const login = row("a", "LOGIN");
  const otp = row("b", "OTP_SECRET");
  const note = row("c", "SECURE_NOTE"); // not loaded by the extension
  const trashed = row("d", "LOGIN");
  const manifest: VaultManifest = {
    counter: 7,
    items: [
      await entry(login, { folderId: "f1", favorite: true }),
      await entry(otp),
      await entry(note),
      await entry(trashed, { deletedAt: "2026-12-01T00:00:00.000Z" }),
    ],
    folders: ["f1"],
  };
  return { login, otp, note, trashed, manifest };
}

describe("compareServedRows", () => {
  it("accepts exactly the logins and authenticators outside Trash, ignoring other types, folders and favourites", async () => {
    const { login, otp, manifest } = await setup();
    expect(await compareServedRows(manifest, [login, otp])).toEqual([]);
  });

  it("reports a hidden item, an extra item, changed contents and an item moved out of Trash", async () => {
    const { login, otp, trashed, manifest } = await setup();
    const tampered = { ...otp, ciphertext: "replayed-older-version" };
    const extra = row("z", "LOGIN");
    expect(await compareServedRows(manifest, [tampered, extra, trashed])).toEqual([
      { kind: "missing-item", id: login.id },
      { kind: "changed-item", id: otp.id, fields: ["content"] },
      { kind: "unexpected-item", id: extra.id },
      { kind: "changed-item", id: trashed.id, fields: ["trash"] },
    ]);
  });

  it("reports a changed type", async () => {
    const { login, otp, manifest } = await setup();
    const asOtp = { ...login, type: "OTP_SECRET" };
    expect(await compareServedRows(manifest, [asOtp, otp])).toEqual([
      { kind: "changed-item", id: login.id, fields: ["type"] },
    ]);
  });
});

describe("checkIntegrity", () => {
  it("opens the stored manifest with the vault key and compares", async () => {
    const key = await generateVaultKey();
    const { login, otp, manifest } = await setup();
    const sealed = await sealManifest(key, manifest, USER);
    const stored = { ...sealed, counter: manifest.counter };
    expect(await checkIntegrity(key, USER, stored, [login, otp], 0)).toEqual({
      status: "ok",
      counter: 7,
    });
    const result = await checkIntegrity(key, USER, stored, [otp], 0);
    expect(result).toEqual({
      status: "mismatch",
      counter: 7,
      problems: [{ kind: "missing-item", id: login.id }],
    });
    expect(needsWarning(result)).toBe(true);
    expect(describeIntegrity(result)).toBe("1 item doesn't match what was last saved in KeyCrypt.");
  });

  it("catches a rollback, a removed manifest and one that doesn't open", async () => {
    const key = await generateVaultKey();
    const { login, otp, manifest } = await setup();
    const sealed = await sealManifest(key, manifest, USER);
    const stored = { ...sealed, counter: manifest.counter };

    expect(await checkIntegrity(key, USER, stored, [login, otp], 8)).toEqual({
      status: "rolled-back",
      served: 7,
      seen: 8,
    });
    expect(await checkIntegrity(key, USER, null, [login, otp], 3)).toEqual({ status: "missing" });
    // Another user's id, another counter or another key: the AAD or key doesn't match.
    for (const [k, user, s] of [
      [key, "someone-else", stored],
      [key, USER, { ...stored, counter: 8 }],
      [await generateVaultKey(), USER, stored],
    ] as const) {
      expect(await checkIntegrity(k, user, s, [login, otp], 0)).toEqual({ status: "invalid" });
    }
  });

  it("checks nothing, and doesn't warn, for a vault that never had a manifest", async () => {
    const key = await generateVaultKey();
    const result = await checkIntegrity(key, USER, null, [row("a", "LOGIN")], 0);
    expect(result).toEqual({ status: "unchecked" });
    expect(needsWarning(result)).toBe(false);
    expect(needsWarning({ status: "ok", counter: 1 })).toBe(false);
  });

  it("describes every warning without item ids", () => {
    const warnings: IntegrityResult[] = [
      { status: "rolled-back", served: 1, seen: 2 },
      { status: "missing" },
      { status: "invalid" },
      {
        status: "mismatch",
        counter: 1,
        problems: [
          { kind: "missing-item", id: "secret-id-1" },
          { kind: "unexpected-item", id: "secret-id-2" },
        ],
      },
    ];
    for (const result of warnings) {
      const text = describeIntegrity(result);
      expect(text.length).toBeGreaterThan(10);
      expect(text).not.toContain("secret-id");
    }
  });
});
