// Hands the master password just chosen at vault setup to the passkey step
// (/vault/setup/passkey), which needs it once to wrap the vault key for a
// passkey. Module memory only, like the vault key itself
// (src/lib/crypto/vault-key.ts): never in the URL, storage or anything sent.
// A reload loses it, and the passkey step then simply moves on to the vault.

let pending: string | null = null;

export function holdNewMasterPassword(masterPassword: string): void {
  pending = masterPassword;
}

export function peekNewMasterPassword(): string | null {
  return pending;
}

export function clearNewMasterPassword(): void {
  pending = null;
}
