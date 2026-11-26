// Public API for lib/crypto — import everything from here, never from sub-modules
// directly (keeps the auditable surface small).

export type { EncryptedPayload } from "./types";

export {
  generateSalt,
  generateIv,
  deriveVaultKey,
  PBKDF2_ITERATIONS,
  SALT_LENGTH,
  IV_LENGTH,
} from "./key-derivation";

export { encryptItem, decryptItem } from "./encryption";

export { itemAad, folderAad, sharedVaultItemAad, sharedVaultNameAad, generateItemId } from "./aad";

export {
  generateTotpSecret,
  totpProvisioningUri,
  generateTotpCode,
  verifyTotpCode,
  generateBackupCodes,
  normalizeBackupCode,
  encryptTotpSecret,
  decryptTotpSecret,
  TotpKeyError,
  TOTP_ISSUER,
  parseTotpInput,
  totpParamsToUri,
  currentTotpCode,
  TotpParseError,
} from "./totp";
export type { TotpParams, TotpAlgorithm } from "./totp";

export {
  generateRecoveryKey,
  parseRecoveryKey,
  formatRecoveryKey,
  deriveRecoveryKek,
  RecoveryKeyFormatError,
  RECOVERY_KEY_BYTES,
} from "./recovery";
export type { ItemAadContext } from "./aad";

export { derivePrfKek, vaultUnlockPrfInput, PrfUnavailableError, PRF_OUTPUT_BYTES } from "./prf";

export {
  generateVaultKey,
  wrapVaultKey,
  unwrapVaultKey,
  exportRawKey,
  importSharedVaultKey,
  SHARED_VAULT_KEY_TYPE,
  VaultKeyUnwrapError,
} from "./key-wrapping";

export {
  deriveKek,
  deriveArgon2idEncryptionKey,
  parseKdfConfig,
  KdfConfigError,
  DEFAULT_ARGON2ID_PARAMS,
  DEFAULT_KDF_CONFIG,
  KDF_LIMITS,
} from "./kdf";
export type { KdfConfig, Argon2idParams, Pbkdf2Params } from "./kdf";
export type { WrappedVaultKey } from "./key-wrapping";

export { createVerificationBlob, verifyVaultKey } from "./verification";

export { setVaultKey, getVaultKey, clearVaultKey, isVaultUnlocked } from "./vault-key";

export { toBase64, fromBase64, bufferToBase64, stringToBytes, bytesToString } from "./utils";

export { hmacSign, hmacVerify } from "./hmac";

export {
  encryptExport,
  decryptExport,
  ExportDecryptionError,
  EXPORT_FORMAT,
  EXPORT_VERSION,
} from "./export";
export type { EncryptedExportFile, EncryptedExportFileV1 } from "./export";

export {
  generatePassword,
  getPasswordStrength,
  estimatePasswordStrength,
  DEFAULT_PASSWORD_OPTIONS,
} from "./password-generator";

export type { PasswordOptions, PasswordStrength } from "./password-generator";
export {
  loadPasswordStrengthEstimator,
  isPasswordStrengthEstimatorLoaded,
} from "./password-strength";
export {
  generatePassphrase,
  passphraseBits,
  PASSPHRASE_LIST_SIZE,
  PASSPHRASE_SEPARATOR,
  PASSPHRASE_WORDS,
} from "./passphrase";

export { countPasswordBreaches, sha1Hex, BreachCheckError, PWNED_PASSWORDS_ORIGIN } from "./breach";

export {
  generateSharingKeyPair,
  unwrapSharingPrivateKey,
  rewrapSharingPrivateKey,
  generateSigningKeyPair,
  unwrapSigningPrivateKey,
  rewrapSigningPrivateKey,
  isValidSigningPublicKey,
  shareSignatureMessage,
  signShare,
  verifyShareSignature,
  importSharingPublicKey,
  isValidSharingPublicKey,
  sharingKeyFingerprint,
  sealShare,
  openShare,
  shareAad,
  ShareDecryptionError,
  SHARING_PUBLIC_KEY_LENGTH,
} from "./sharing";
export type { SharingKeyPairRecord, SigningKeyRecord, SealedShare, ShareContext } from "./sharing";

export {
  sshKeyFingerprint,
  sshPublicKeyFromPrivateKey,
  parseSshPublicKey,
  SshKeyFormatError,
} from "./ssh";

export {
  itemHash,
  manifestAad,
  encodeManifest,
  sealManifest,
  openManifest,
  ManifestError,
} from "./manifest";
export type { ManifestEntry, VaultManifest } from "./manifest";

export {
  decryptBitwardenExport,
  isBitwardenPasswordProtected,
  BitwardenExportError,
} from "./bitwarden-export";
export { readKdbx, isKdbx, KdbxImportError } from "./kdbx";
export type { KdbxEntry } from "./kdbx";
