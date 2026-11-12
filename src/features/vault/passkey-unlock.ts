import {
  deriveKek,
  derivePrfKek,
  fromBase64,
  generateSalt,
  parseKdfConfig,
  PrfUnavailableError,
  unwrapVaultKey,
  vaultUnlockPrfInput,
  VaultKeyUnwrapError,
  verifyVaultKey,
  wrapVaultKey,
} from "@/lib/crypto";
import { getVaultMetaAction, type VaultMetaForUnlock } from "@/server/vault-actions";
import { enrollVaultUnlockKeyAction } from "@/server/vault-unlock-key-actions";

// Browser side of "Unlock with passkey" (WebAuthn PRF). The passkey's PRF
// output never leaves this page; it becomes a key-encryption key
// (derivePrfKek, src/lib/crypto/prf.ts) that wraps or unwraps the vault key.
// The WebAuthn request here is only a local key derivation: the server checks
// nothing about it, and gets only the wrapped key.

export interface EnrolledUnlockKey {
  credentialId: string;
  wrappedKey: string;
  iv: string;
}

const b64urlToBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return fromBase64(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
};

/** Whether this browser can (probably) evaluate PRF. Unknown counts as yes; a real try decides. */
export async function prfMaybeSupported(): Promise<boolean> {
  if (typeof window === "undefined" || !window.PublicKeyCredential) return false;
  const caps = (
    PublicKeyCredential as unknown as {
      getClientCapabilities?: () => Promise<Record<string, boolean>>;
    }
  ).getClientCapabilities;
  if (!caps) return true;
  try {
    const result = await caps.call(PublicKeyCredential);
    return result["extension:prf"] !== false;
  } catch {
    return true;
  }
}

/** Ask one of `credentialIds` for its PRF output (user verification required). */
async function evaluatePrf(
  credentialIds: string[]
): Promise<{ credentialId: string; output: Uint8Array<ArrayBuffer> }> {
  const credential = (await navigator.credentials.get({
    publicKey: {
      // Not checked by any server: only the PRF output matters here.
      challenge: generateSalt(),
      rpId: window.location.hostname,
      allowCredentials: credentialIds.map((id) => ({ type: "public-key", id: b64urlToBytes(id) })),
      userVerification: "required",
      timeout: 60_000,
      extensions: { prf: { eval: { first: await vaultUnlockPrfInput() } } },
    } as PublicKeyCredentialRequestOptions,
  })) as PublicKeyCredential | null;
  if (!credential) throw new PrfUnavailableError("No passkey was used.");

  const results = (
    credential.getClientExtensionResults() as {
      prf?: { results?: { first?: BufferSource } };
    }
  ).prf?.results?.first;
  if (!results) throw new PrfUnavailableError();
  const output = new Uint8Array(
    results instanceof ArrayBuffer
      ? results
      : results.buffer.slice(results.byteOffset, results.byteOffset + results.byteLength)
  );
  return { credentialId: credential.id, output };
}

function describe(e: unknown): string {
  if (e instanceof PrfUnavailableError) return e.message;
  if (e instanceof DOMException && e.name === "NotAllowedError") return "No passkey was used.";
  return "That passkey couldn't be used.";
}

/**
 * Settings → Passkeys → "Use to unlock vault". Needs the master password (to
 * unwrap a short-lived extractable copy of the vault key, as for the recovery
 * kit) and a recent account-password confirmation on the server.
 */
export async function enrollPasskeyUnlock(
  credentialId: string,
  masterPassword: string,
  userId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const meta = await getVaultMetaAction();
  if (!meta || meta.cryptoVersion !== 2 || !meta.wrappedVaultKey || !meta.wrapIv) {
    return { ok: false, error: "Lock and unlock your vault to finish its upgrade first." };
  }
  const current = { wrappedKey: meta.wrappedVaultKey, iv: meta.wrapIv };

  let extractableCopy: CryptoKey;
  try {
    const kek = await deriveKek(
      masterPassword,
      fromBase64(meta.salt),
      parseKdfConfig(meta.kdf, meta.kdfParams)
    );
    extractableCopy = await unwrapVaultKey(current, kek, { extractable: true });
  } catch (e) {
    if (e instanceof VaultKeyUnwrapError) return { ok: false, error: "Incorrect master password." };
    throw e;
  }

  let prf;
  try {
    prf = await evaluatePrf([credentialId]);
  } catch (e) {
    return { ok: false, error: describe(e) };
  }
  try {
    const wrapped = await wrapVaultKey(
      extractableCopy,
      await derivePrfKek(prf.output, userId, prf.credentialId)
    );
    const result = await enrollVaultUnlockKeyAction({
      credentialId: prf.credentialId,
      wrappedKey: wrapped.wrappedKey,
      iv: wrapped.iv,
      currentWrappedVaultKey: current.wrappedKey,
      currentWrapIv: current.iv,
    });
    if (result.error) return { ok: false, error: result.error };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: describe(e) };
  } finally {
    prf.output.fill(0); // best effort: don't leave the PRF output in memory
  }
}

/** The unlock page's "Unlock with passkey": returns the (non-extractable) vault key. */
export async function unlockWithPasskey(
  keys: EnrolledUnlockKey[],
  meta: Pick<VaultMetaForUnlock, "verificationBlob" | "verificationIv">,
  userId: string
): Promise<{ ok: true; vaultKey: CryptoKey } | { ok: false; error: string }> {
  let prf;
  try {
    prf = await evaluatePrf(keys.map((k) => k.credentialId));
  } catch (e) {
    return { ok: false, error: describe(e) };
  }
  try {
    const enrolled = keys.find((k) => k.credentialId === prf.credentialId);
    if (!enrolled) return { ok: false, error: "That passkey isn't set up to unlock this vault." };
    const vaultKey = await unwrapVaultKey(
      { wrappedKey: enrolled.wrappedKey, iv: enrolled.iv },
      await derivePrfKek(prf.output, userId, prf.credentialId)
    );
    const verifier = { ciphertext: meta.verificationBlob, iv: meta.verificationIv };
    if (!(await verifyVaultKey(vaultKey, verifier))) {
      return { ok: false, error: "That passkey couldn't unlock this vault." };
    }
    return { ok: true, vaultKey };
  } catch (e) {
    if (e instanceof VaultKeyUnwrapError) {
      return { ok: false, error: "That passkey couldn't unlock this vault." };
    }
    return { ok: false, error: describe(e) };
  } finally {
    prf.output.fill(0);
  }
}
