#!/usr/bin/env node
// Writes the encrypted import fixtures in src/features/vault/import/__tests__/fixtures:
//
//   bitwarden-protected-pbkdf2.json    Bitwarden password-protected export, PBKDF2
//   bitwarden-protected-argon2id.json  the same, Argon2id
//   keepass.kdbx                       a KDBX 4 database (Argon2d, AES), made with kdbxweb
//
// The Bitwarden files follow Bitwarden's own exporter (clients:
// base-vault-export.service.ts; SDK: bitwarden-crypto kdf.rs), written here
// independently of src/lib/crypto/bitwarden-export.ts, and wrap fixtures/bitwarden.json.
// Salts and IVs are random, so each run gives different (equally valid) files.
// Every password below is a test value.
//
//   node scripts/generate-import-fixtures.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { argon2d, argon2id } from "hash-wasm";
import * as kdbxweb from "kdbxweb";

const dir = fileURLToPath(
  new URL("../src/features/vault/import/__tests__/fixtures/", import.meta.url)
);
const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const b64 = (b) => Buffer.from(new Uint8Array(b)).toString("base64");
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

export const BITWARDEN_PASSWORD = "bitwarden-fixture-password ✓";
export const KEEPASS_PASSWORD = "keepass-fixture-password";

async function hkdfExpand(prk, info) {
  const key = await subtle.importKey("raw", prk, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return subtle.sign("HMAC", key, enc.encode(`${info}\u0001`));
}

async function bitwardenExport(plainJson, kdf) {
  const salt = b64(random(16));
  let master;
  if (kdf.kdfType === 0) {
    const base = await subtle.importKey("raw", enc.encode(BITWARDEN_PASSWORD), "PBKDF2", false, [
      "deriveBits",
    ]);
    master = await subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: kdf.kdfIterations },
      base,
      256
    );
  } else {
    master = await argon2id({
      password: BITWARDEN_PASSWORD,
      salt: new Uint8Array(await subtle.digest("SHA-256", enc.encode(salt))),
      iterations: kdf.kdfIterations,
      memorySize: kdf.kdfMemory * 1024,
      parallelism: kdf.kdfParallelism,
      hashLength: 32,
      outputType: "binary",
    });
  }
  const encKey = await subtle.importKey("raw", await hkdfExpand(master, "enc"), "AES-CBC", false, [
    "encrypt",
  ]);
  const macKey = await subtle.importKey(
    "raw",
    await hkdfExpand(master, "mac"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const encString = async (text) => {
    const iv = random(16);
    const ct = new Uint8Array(
      await subtle.encrypt({ name: "AES-CBC", iv }, encKey, enc.encode(text))
    );
    const mac = await subtle.sign("HMAC", macKey, new Uint8Array([...iv, ...ct]));
    return `2.${b64(iv)}|${b64(ct)}|${b64(mac)}`;
  };
  return JSON.stringify(
    {
      encrypted: true,
      passwordProtected: true,
      salt,
      kdfType: kdf.kdfType,
      kdfIterations: kdf.kdfIterations,
      ...(kdf.kdfType === 1 && { kdfMemory: kdf.kdfMemory, kdfParallelism: kdf.kdfParallelism }),
      encKeyValidation_DO_NOT_EDIT: await encString(globalThis.crypto.randomUUID()),
      data: await encString(plainJson),
    },
    null,
    2
  );
}

async function keepassDatabase() {
  kdbxweb.CryptoEngine.setArgon2Impl(
    async (password, salt, memory, iterations, length, parallelism, type) => {
      const params = {
        password: new Uint8Array(password),
        salt: new Uint8Array(salt),
        memorySize: memory,
        iterations,
        parallelism,
        hashLength: length,
        outputType: "binary",
      };
      return new Uint8Array(await (type === 2 ? argon2id(params) : argon2d(params))).buffer;
    }
  );
  const db = kdbxweb.Kdbx.create(
    new kdbxweb.Credentials(kdbxweb.ProtectedValue.fromString(KEEPASS_PASSWORD)),
    "Fixture"
  );
  db.setVersion(4);
  // Small Argon2 cost so tests stay quick.
  db.header.kdfParameters.set(
    "M",
    kdbxweb.VarDictionary.ValueType.UInt64,
    kdbxweb.Int64.from(1024 * 1024)
  );
  db.header.kdfParameters.set("I", kdbxweb.VarDictionary.ValueType.UInt64, kdbxweb.Int64.from(2));
  const root = db.getDefaultGroup();
  const entry = (group, fields) => {
    const e = db.createEntry(group);
    for (const [k, v] of Object.entries(fields)) {
      e.fields.set(k, k === "Password" ? kdbxweb.ProtectedValue.fromString(v) : v);
    }
    return e;
  };
  entry(root, {
    Title: "Mail",
    UserName: "me@example.test",
    Password: "mail-Pa55word!",
    URL: "https://mail.example.test",
    Notes: "Personal mail",
    otp: "otpauth://totp/Mail:me?secret=JBSWY3DPEHPK3PXP&issuer=Mail",
  });
  const work = db.createGroup(root, "Work");
  entry(work, {
    Title: "Build server",
    UserName: "ci",
    Password: "ci-S3cret",
    URL: "https://ci.example.test",
  });
  const infra = db.createGroup(work, "Infra");
  entry(infra, {
    Title: "Router admin",
    UserName: "admin",
    Password: "r0uter!",
    URL: "",
    Notes: "Rack 3",
  });
  entry(db.createGroup(root, "Notes"), { Title: "Door code", Notes: "Front: 1234" });
  const old = entry(root, { Title: "Old bank", UserName: "gone", Password: "deleted" });
  db.remove(old); // into the recycle bin: not imported
  return db.save();
}

const plain = readFileSync(`${dir}bitwarden.json`, "utf8");
writeFileSync(
  `${dir}bitwarden-protected-pbkdf2.json`,
  `${await bitwardenExport(plain, { kdfType: 0, kdfIterations: 100_000 })}\n`
);
writeFileSync(
  `${dir}bitwarden-protected-argon2id.json`,
  `${await bitwardenExport(plain, { kdfType: 1, kdfIterations: 3, kdfMemory: 16, kdfParallelism: 4 })}\n`
);
writeFileSync(`${dir}keepass.kdbx`, Buffer.from(await keepassDatabase()));
console.log("Wrote the Bitwarden and KeePass import fixtures.");
