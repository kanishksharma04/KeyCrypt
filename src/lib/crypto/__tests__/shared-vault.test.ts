import { describe, expect, it } from "vitest";
import {
  decryptItem,
  encryptItem,
  exportRawKey,
  generateVaultKey,
  importSharedVaultKey,
  itemAad,
  SHARED_VAULT_KEY_TYPE,
  sharedVaultItemAad,
  sharedVaultNameAad,
  toBase64,
} from "../index";

const VAULT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const ITEM = "3f2b8c1e-5d4a-4b6f-9e7d-1a2b3c4d5e6f";

describe("shared vault crypto (ADR 0005)", () => {
  it("binds items and names to their vault, apart from personal items", async () => {
    expect(sharedVaultItemAad({ vaultId: VAULT, itemId: ITEM, type: "LOGIN" })).toBe(
      `kc:v2-svault-item|${VAULT}|${ITEM}|LOGIN`
    );
    expect(sharedVaultNameAad(VAULT)).toBe(`kc:v2-svault-name|${VAULT}`);
    expect(() => sharedVaultItemAad({ vaultId: "a|b", itemId: ITEM, type: "LOGIN" })).toThrow();
    expect(() => sharedVaultNameAad("")).toThrow();
    // The key-delivery type can't be confused with an item type.
    expect(SHARED_VAULT_KEY_TYPE).toBe("SHARED_VAULT_KEY");

    const key = await generateVaultKey();
    const aad = sharedVaultItemAad({ vaultId: VAULT, itemId: ITEM, type: "LOGIN" });
    const sealed = await encryptItem(key, { name: "Router" }, aad);
    await expect(
      decryptItem(key, sealed, sharedVaultItemAad({ vaultId: ITEM, itemId: ITEM, type: "LOGIN" }))
    ).rejects.toThrow();
    await expect(
      decryptItem(key, sealed, itemAad({ userId: VAULT, itemId: ITEM, type: "LOGIN" }))
    ).rejects.toThrow();
  });

  it("moves the key as raw bytes and imports it non-extractable", async () => {
    const key = await generateVaultKey();
    const raw = await exportRawKey(key);
    const imported = await importSharedVaultKey(raw);
    expect(imported.extractable).toBe(false);
    const sealed = await encryptItem(key, { x: 1 }, "aad");
    expect(await decryptItem(imported, sealed, "aad")).toEqual({ x: 1 });
    await expect(importSharedVaultKey(toBase64(new Uint8Array(16)))).rejects.toThrow();
  });
});
