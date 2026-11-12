import { sshKeyFingerprint, sshPublicKeyFromPrivateKey } from "@/lib/crypto";
import type { SshKeySecret } from "@/types/vault";

/**
 * Fill in what can be computed in the browser before an SSH key is saved:
 * the public key (read from an OpenSSH private key when it's missing) and the
 * SHA-256 fingerprint of the public key. A public key that can't be parsed
 * keeps its text and gets no fingerprint.
 */
export async function completeSshKey(secret: SshKeySecret): Promise<SshKeySecret> {
  const publicKey = secret.publicKey.trim() || sshPublicKeyFromPrivateKey(secret.privateKey) || "";
  let fingerprint = "";
  if (publicKey) {
    try {
      fingerprint = await sshKeyFingerprint(publicKey);
    } catch {
      fingerprint = "";
    }
  }
  return { ...secret, publicKey, fingerprint };
}
