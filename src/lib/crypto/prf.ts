import { stringToBytes } from "./utils";

// "Unlock with passkey" (WebAuthn PRF extension).
//
// A passkey that supports PRF returns 32 secret bytes for a given input: the
// same bytes every time for the same credential and input, and only after user
// verification on the device. Those bytes never leave the browser. We derive a
// key-encryption key from them with HKDF-SHA-256, bound to the user id and the
// credential id, and wrap the SAME vault key under it (like the recovery key).
// The server stores only that wrapped key (VaultUnlockKey).
//
// Domain separation: the PRF input, the HKDF salt and the HKDF info all carry
// their own "keycrypt:prf…" labels, distinct from the recovery key's
// ("keycrypt:recovery…"), so the two KEKs can never coincide.

export const PRF_OUTPUT_BYTES = 32;

const PRF_INPUT_LABEL = "keycrypt:prf-input:vault-unlock:v1";
const PRF_HKDF_SALT = "keycrypt:prf:v1";
const PRF_HKDF_INFO = "keycrypt:prf-kek:v1";

export class PrfUnavailableError extends Error {
  constructor(message = "This passkey can't unlock the vault (no PRF support).") {
    super(message);
    this.name = "PrfUnavailableError";
  }
}

/**
 * The fixed PRF input ("salt" in WebAuthn terms) sent with every vault-unlock
 * request: SHA-256 of a versioned label, 32 bytes.
 */
export async function vaultUnlockPrfInput(): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(
    await globalThis.crypto.subtle.digest("SHA-256", stringToBytes(PRF_INPUT_LABEL))
  );
}

/**
 * The key-encryption key for a passkey's PRF output. Non-extractable,
 * wrapKey/unwrapKey only. Throws PrfUnavailableError unless given exactly 32 bytes.
 */
export async function derivePrfKek(
  prfOutput: Uint8Array<ArrayBuffer>,
  userId: string,
  credentialId: string
): Promise<CryptoKey> {
  if (prfOutput.byteLength !== PRF_OUTPUT_BYTES) throw new PrfUnavailableError();
  if (!userId || !credentialId || userId.includes("|") || credentialId.includes("|")) {
    throw new Error("Invalid PRF key binding");
  }
  const base = await globalThis.crypto.subtle.importKey("raw", prfOutput, "HKDF", false, [
    "deriveKey",
  ]);
  return globalThis.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: stringToBytes(PRF_HKDF_SALT).buffer,
      info: stringToBytes(`${PRF_HKDF_INFO}|${userId}|${credentialId}`).buffer,
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"]
  );
}
