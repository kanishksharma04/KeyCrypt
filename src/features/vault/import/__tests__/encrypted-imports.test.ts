import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { decryptBitwardenExport, isKdbx } from "@/lib/crypto";
import {
  countByType,
  detectBinaryFormat,
  detectImportFormat,
  ImportFormatError,
  parseImportFile,
} from "..";

// Password-protected Bitwarden exports and KeePass databases
// (fixtures from scripts/generate-import-fixtures.mjs; test passwords only).

const BITWARDEN_PASSWORD = "bitwarden-fixture-password ✓";
const KEEPASS_PASSWORD = "keepass-fixture-password";
const path = (name: string) => resolve(__dirname, "fixtures", name);
const text = (name: string) => readFileSync(path(name), "utf8");
const bytes = (name: string) => {
  const b = readFileSync(path(name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

describe("Bitwarden password-protected export", () => {
  it.each(["bitwarden-protected-pbkdf2.json", "bitwarden-protected-argon2id.json"])(
    "%s: detected, decrypted, and read like the plain export",
    async (file) => {
      expect(detectImportFormat(text(file))).toBe("bitwarden-encrypted-json");
      const decrypted = await parseImportFile(
        "bitwarden-encrypted-json",
        text(file),
        BITWARDEN_PASSWORD
      );
      const plain = await parseImportFile("bitwarden-json", text("bitwarden.json"));
      expect(decrypted).toEqual(plain);
      expect(countByType(decrypted).LOGIN).toBe(2);
    }
  );

  it("refuses a wrong password, a changed file and out-of-bounds settings", async () => {
    const file = text("bitwarden-protected-pbkdf2.json");
    await expect(
      parseImportFile("bitwarden-encrypted-json", file, "wrong password")
    ).rejects.toThrow("Wrong password for this Bitwarden export.");
    await expect(parseImportFile("bitwarden-encrypted-json", file, "")).rejects.toBeInstanceOf(
      ImportFormatError
    );

    const json = JSON.parse(file) as Record<string, unknown>;
    const data = json.data as string;
    const [head, ct, mac] = data.split("|");
    const flipped = `${head}|${ct!.slice(0, 10)}${ct![10] === "A" ? "B" : "A"}${ct!.slice(11)}|${mac}`;
    await expect(
      decryptBitwardenExport(JSON.stringify({ ...json, data: flipped }), BITWARDEN_PASSWORD)
    ).rejects.toThrow("damaged");

    for (const bad of [
      { kdfIterations: 1 },
      { kdfIterations: 50_000_000 },
      { kdfType: 1, kdfIterations: 3, kdfMemory: 4096, kdfParallelism: 4 },
      { kdfType: 7 },
    ]) {
      await expect(
        decryptBitwardenExport(JSON.stringify({ ...json, ...bad }), BITWARDEN_PASSWORD)
      ).rejects.toThrow("key settings");
    }
  });
});

describe("KeePass database", () => {
  it("is recognised by its signature", () => {
    expect(isKdbx(new Uint8Array(bytes("keepass.kdbx")))).toBe(true);
    expect(detectBinaryFormat(new Uint8Array(bytes("keepass.kdbx")))).toBe("keepass-kdbx");
    expect(detectBinaryFormat(new TextEncoder().encode("{}"))).toBeNull();
  });

  it("imports entries with their group as the folder, notes and TOTP, and skips the recycle bin", async () => {
    const result = await parseImportFile(
      "keepass-kdbx",
      "",
      KEEPASS_PASSWORD,
      bytes("keepass.kdbx")
    );
    expect(result.skipped).toEqual([]);
    const byName = Object.fromEntries(result.items.map((i) => [i.name, i]));
    expect(Object.keys(byName).sort()).toEqual([
      "Build server",
      "Door code",
      "Mail",
      "Router admin",
    ]);
    expect(byName["Mail"]).toMatchObject({
      type: "LOGIN",
      secret: {
        username: "me@example.test",
        password: "mail-Pa55word!",
        url: "https://mail.example.test",
        notes: "Personal mail",
        totp: expect.stringContaining("secret=JBSWY3DPEHPK3PXP"),
      },
    });
    expect(byName["Mail"]).not.toHaveProperty("folder");
    expect(byName["Build server"]).toMatchObject({ type: "LOGIN", folder: "Work" });
    expect(byName["Router admin"]).toMatchObject({
      folder: "Work/Infra",
      secret: { username: "admin", password: "r0uter!", notes: "Rack 3" },
    });
    expect(byName["Door code"]).toMatchObject({
      type: "SECURE_NOTE",
      folder: "Notes",
      secret: { content: "Front: 1234" },
    });
  });

  it("refuses a wrong password and a file that isn't a database", async () => {
    await expect(
      parseImportFile("keepass-kdbx", "", "wrong", bytes("keepass.kdbx"))
    ).rejects.toThrow("Wrong password for this KeePass database.");
    await expect(
      parseImportFile(
        "keepass-kdbx",
        "",
        KEEPASS_PASSWORD,
        new TextEncoder().encode("not kdbx").buffer
      )
    ).rejects.toBeInstanceOf(ImportFormatError);
  });
});
