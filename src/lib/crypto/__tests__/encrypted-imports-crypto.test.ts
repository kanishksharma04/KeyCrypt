import { describe, expect, it } from "vitest";
import { argon2d, argon2id } from "hash-wasm";
import * as kdbxweb from "kdbxweb";
import { argon2 as kdbxArgon2 } from "../kdbx";
import {
  BitwardenExportError,
  decryptBitwardenExport,
  encodeManifest,
  encryptItem,
  generateVaultKey,
  isValidSigningPublicKey,
  KdbxImportError,
  manifestAad,
  ManifestError,
  openManifest,
  readKdbx,
} from "../index";

// Edge cases of the encrypted-import and manifest code: bounds and malformed
// input that the fixture-based tests don't reach.

const bytes = (s: string) => new TextEncoder().encode(s).buffer;

describe("the Argon2 hook KeePass import gives kdbxweb", () => {
  const ok = { memory: 1024, iterations: 2, length: 32, parallelism: 1 };
  const run = (o: Partial<typeof ok & { type: number; version: number }> = {}) => {
    const p = { ...ok, type: 2, version: 0x13, ...o };
    return kdbxArgon2(
      bytes("pw"),
      bytes("salt-salt-salt-1"),
      p.memory,
      p.iterations,
      p.length,
      p.parallelism,
      p.type,
      p.version
    );
  };

  it("computes Argon2id (type 2) and Argon2d (type 0) like hash-wasm", async () => {
    const params = {
      password: new Uint8Array(bytes("pw")),
      salt: new Uint8Array(bytes("salt-salt-salt-1")),
      memorySize: 1024,
      iterations: 2,
      parallelism: 1,
      hashLength: 32,
      outputType: "binary" as const,
    };
    expect(new Uint8Array(await run({ type: 2 }))).toEqual(await argon2id(params));
    expect(new Uint8Array(await run({ type: 0 }))).toEqual(await argon2d(params));
  });

  it.each([
    ["Argon2 version 1.0", { version: 0x10 }],
    ["Argon2i", { type: 1 }],
    ["too little memory", { memory: 4 }],
    ["more than 1 GiB", { memory: 2_000_000 }],
    ["zero iterations", { iterations: 0 }],
    ["over 100 iterations", { iterations: 101 }],
    ["no parallelism", { parallelism: 0 }],
    ["parallelism over 16", { parallelism: 17 }],
    ["a short output", { length: 8 }],
    ["a long output", { length: 128 }],
  ])("refuses %s", async (_label, settings) => {
    await expect(run(settings)).rejects.toBeInstanceOf(KdbxImportError);
  });

  it("a database whose settings are out of bounds is refused with that reason", async () => {
    kdbxweb.CryptoEngine.setArgon2Impl(
      async (password, salt, memory, iterations, length, parallelism, type) => {
        const params = {
          password: new Uint8Array(password),
          salt: new Uint8Array(salt),
          memorySize: memory,
          iterations,
          parallelism,
          hashLength: length,
          outputType: "binary" as const,
        };
        return new Uint8Array(await (type === 2 ? argon2id(params) : argon2d(params))).buffer;
      }
    );
    const db = kdbxweb.Kdbx.create(
      new kdbxweb.Credentials(kdbxweb.ProtectedValue.fromString("pw")),
      "x"
    );
    db.setVersion(4);
    db.header.kdfParameters!.set(
      "M",
      kdbxweb.VarDictionary.ValueType.UInt64,
      kdbxweb.Int64.from(1024 * 1024)
    );
    db.header.kdfParameters!.set(
      "I",
      kdbxweb.VarDictionary.ValueType.UInt64,
      kdbxweb.Int64.from(150)
    );
    const file = await db.save();
    await expect(readKdbx(file, "pw")).rejects.toThrow("key settings KeyCrypt can't open");
  });
});

describe("Bitwarden export edge cases", () => {
  const base = {
    encrypted: true,
    passwordProtected: true,
    salt: "c2FsdA==",
    kdfType: 0,
    kdfIterations: 5_000,
    encKeyValidation_DO_NOT_EDIT: "2.AAAA|AAAA|AAAA",
    data: "2.AAAA|AAAA|AAAA",
  };

  it("refuses files that aren't password-protected exports, or have no salt", async () => {
    await expect(decryptBitwardenExport('{"items": []}', "pw")).rejects.toThrow(
      "isn't a password-protected Bitwarden export"
    );
    await expect(decryptBitwardenExport("not json", "pw")).rejects.toBeInstanceOf(
      BitwardenExportError
    );
    for (const salt of [undefined, "", 42]) {
      await expect(decryptBitwardenExport(JSON.stringify({ ...base, salt }), "pw")).rejects.toThrow(
        "no salt"
      );
    }
  });

  it("refuses a validation field that isn't an encrypted string", async () => {
    for (const field of [null, 7, "3.a|b|c", "2.only-one-part"]) {
      await expect(
        decryptBitwardenExport(
          JSON.stringify({ ...base, encKeyValidation_DO_NOT_EDIT: field }),
          "pw"
        )
      ).rejects.toThrow("damaged");
    }
  });
});

describe("vault manifest edge cases", () => {
  it("keeps the canonical order stable for equal ids", () => {
    const entry = {
      id: "a",
      type: "LOGIN",
      hash: "h",
      folderId: null,
      favorite: false,
      deletedAt: null,
    };
    const encoded = encodeManifest({
      counter: 1,
      items: [entry, { ...entry, hash: "h2" }],
      folders: [],
    });
    expect((encoded[2] as unknown[][]).map((e) => e[2])).toEqual(["h", "h2"]);
  });

  it.each([
    ["a non-string id", [7, "LOGIN", "h", null, 0, null]],
    ["an empty type", ["a", "", "h", null, 0, null]],
    ["a non-string hash", ["a", "LOGIN", null, null, 0, null]],
    ["a numeric folder", ["a", "LOGIN", "h", 5, 0, null]],
  ])("refuses an entry with %s", async (_label, entry) => {
    const key = await generateVaultKey();
    const sealed = await encryptItem(key, [1, 1, [entry], []], manifestAad("u1", 1));
    await expect(openManifest(key, { ...sealed, counter: 1 }, "u1")).rejects.toBeInstanceOf(
      ManifestError
    );
  });
});

describe("signing public keys", () => {
  it("must be exactly a P-256 SPKI's length", async () => {
    expect(await isValidSigningPublicKey("")).toBe(false);
    expect(await isValidSigningPublicKey("A".repeat(200))).toBe(false);
  });
});
