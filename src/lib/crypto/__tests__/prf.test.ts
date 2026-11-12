import { describe, expect, it } from "vitest";
import {
  deriveRecoveryKek,
  derivePrfKek,
  generateVaultKey,
  PrfUnavailableError,
  unwrapVaultKey,
  vaultUnlockPrfInput,
  VaultKeyUnwrapError,
  wrapVaultKey,
} from "../index";

const USER = "cuser000000000000000000001";
const CREDENTIAL = "Y3JlZGVudGlhbC1pZA";
const prfOutput = (fill: number) => new Uint8Array(32).fill(fill);

async function wrappedUnder(kek: CryptoKey) {
  const vaultKey = await generateVaultKey();
  return { vaultKey, wrapped: await wrapVaultKey(vaultKey, kek) };
}

describe("vault unlock with a passkey (WebAuthn PRF)", () => {
  it("uses a fixed, labelled 32-byte PRF input", async () => {
    const a = await vaultUnlockPrfInput();
    expect(a.byteLength).toBe(32);
    expect(Buffer.from(await vaultUnlockPrfInput()).equals(Buffer.from(a))).toBe(true);
  });

  it("derives the same KEK from the same PRF output, user and credential", async () => {
    const { vaultKey, wrapped } = await wrappedUnder(
      await derivePrfKek(prfOutput(7), USER, CREDENTIAL)
    );
    const unwrapped = await unwrapVaultKey(
      wrapped,
      await derivePrfKek(prfOutput(7), USER, CREDENTIAL),
      { extractable: true }
    );
    const raw = (k: CryptoKey) => globalThis.crypto.subtle.exportKey("raw", k);
    expect(Buffer.from(await raw(unwrapped)).equals(Buffer.from(await raw(vaultKey)))).toBe(true);
  });

  it.each([
    ["another PRF output", prfOutput(8), USER, CREDENTIAL],
    ["another user", prfOutput(7), "cuser000000000000000000002", CREDENTIAL],
    ["another credential", prfOutput(7), USER, "b3RoZXItY3JlZGVudGlhbA"],
  ])("can't unwrap with %s", async (_label, output, user, credential) => {
    const { wrapped } = await wrappedUnder(await derivePrfKek(prfOutput(7), USER, CREDENTIAL));
    await expect(
      unwrapVaultKey(wrapped, await derivePrfKek(output, user, credential))
    ).rejects.toBeInstanceOf(VaultKeyUnwrapError);
  });

  it("is a different key from the recovery KEK, even for related input bytes", async () => {
    const bytes = new Uint8Array(32).fill(9);
    const { wrapped } = await wrappedUnder(await derivePrfKek(bytes, USER, CREDENTIAL));
    await expect(
      unwrapVaultKey(wrapped, await deriveRecoveryKek(bytes.slice(0, 16), USER))
    ).rejects.toBeInstanceOf(VaultKeyUnwrapError);
  });

  it("is non-extractable and limited to wrapping", async () => {
    const kek = await derivePrfKek(prfOutput(1), USER, CREDENTIAL);
    expect(kek.extractable).toBe(false);
    expect([...kek.usages].sort()).toEqual(["unwrapKey", "wrapKey"]);
  });

  it("refuses PRF output of the wrong length, and ambiguous bindings", async () => {
    for (const length of [0, 16, 31, 33, 64]) {
      await expect(derivePrfKek(new Uint8Array(length), USER, CREDENTIAL)).rejects.toBeInstanceOf(
        PrfUnavailableError
      );
    }
    await expect(derivePrfKek(prfOutput(1), "a|b", CREDENTIAL)).rejects.toThrow(
      "Invalid PRF key binding"
    );
    await expect(derivePrfKek(prfOutput(1), USER, "")).rejects.toThrow("Invalid PRF key binding");
  });
});
