import { z } from "zod";
import { VaultItemType } from "@/generated/prisma/enums";
import { emailSchema } from "./auth";

// Input schemas for server actions (src/server/*). Every exported action
// safeParses its input with one of these before doing anything else and
// returns { error: "Invalid input" } on failure, never echoing the input.
//
// The server only ever sees ciphertext, so these check shape and size, not content.

export const INVALID_INPUT = "Invalid input" as const;

// ─── Primitives ──────────────────────────────────────────────────────────────

/** Standard base64 (RFC 4648 §4) with padding, as produced by btoa(). */
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const base64 = (opts: { min?: number; max?: number; length?: number }) => {
  let s = z.string();
  if (opts.length !== undefined) s = s.length(opts.length);
  if (opts.min !== undefined) s = s.min(opts.min);
  if (opts.max !== undefined) s = s.max(opts.max);
  return s.regex(BASE64_RE);
};

/**
 * Item ids: server-generated cuids ("c" + 24 lowercase alphanumerics) for older
 * rows, or UUID v4 generated in the browser (crypto v2 binds the id into the
 * item's AAD, so it must exist before encryption).
 */
export const idSchema = z
  .string()
  .regex(/^(c[a-z0-9]{24}|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/);

export const itemTypeSchema = z.nativeEnum(VaultItemType);

/** AES-256-GCM ciphertext (+ 16-byte tag), base64. */
export const ciphertextSchema = base64({ min: 4, max: 200_000 });

/** 96-bit AES-GCM IV: 12 bytes → exactly 16 base64 characters. */
export const ivSchema = base64({ length: 16 });

/** 128-bit PBKDF2 salt: 16 bytes → exactly 24 base64 characters. */
export const saltSchema = base64({ length: 24 });

/** Encrypted known-plaintext verification blob. */
export const verificationBlobSchema = base64({ min: 4, max: 512 });

/** Email-verification / password-reset token: randomBytes(32) as hex. */
export const tokenSchema = z.string().regex(/^[0-9a-f]{64}$/);

// ─── Action inputs ───────────────────────────────────────────────────────────

/**
 * The next vault manifest (docs/adr/0003-vault-integrity.md), sent with every
 * write: ciphertext only, applied if the stored counter is still `expectedCounter`.
 * About 100 bytes per item, so a full vault (MAX_VAULT_ITEMS) stays under ~1 MB.
 */
export const manifestUpdateSchema = z.object({
  ciphertext: base64({ min: 4, max: 1_500_000 }),
  iv: ivSchema,
  expectedCounter: z.number().int().min(0).max(2_000_000_000),
});
const withManifest = { manifest: manifestUpdateSchema.optional() };

/** The first manifest of a vault that has none yet (trust on first use). */
export const initManifestInput = manifestUpdateSchema;

// Item names are encrypted with the secret (crypto v2); the server never receives them.
const newItemFields = z.object({
  id: idSchema,
  type: itemTypeSchema,
  ciphertext: ciphertextSchema,
  iv: ivSchema,
});
export const createVaultItemInput = newItemFields.extend(withManifest);

/** A browser-generated folder id (UUID v4, bound into the name's AAD). */
export const folderIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

/**
 * Import: up to 50 new items per call (crypto v2, ids generated in the browser),
 * each optionally filed in one of the user's folders.
 */
export const IMPORT_BATCH_MAX = 50;
export const createVaultItemsBatchInput = z.object({
  ...withManifest,
  items: z
    .array(
      newItemFields.extend({
        favorite: z.boolean(),
        folderId: folderIdSchema.nullable().optional(),
      })
    )
    .min(1)
    .max(IMPORT_BATCH_MAX)
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length, {
      message: "Duplicate ids",
    }),
});

// ─── Folders ─────────────────────────────────────────────────────────────────
// Folder names are encrypted in the browser; the server sees ciphertext only.

/** AES-GCM of {"name": ...}; a 100-character name stays well under this. */
const folderNameCiphertextSchema = base64({ min: 4, max: 2048 });

export const MAX_FOLDERS = 200;

export const folderInput = z.object({
  id: folderIdSchema,
  nameCiphertext: folderNameCiphertextSchema,
  nameIv: ivSchema,
  ...withManifest,
});

export const folderIdInput = z.object({ id: folderIdSchema, ...withManifest });

export const moveItemInput = z.object({
  itemId: idSchema,
  /** null moves the item out of any folder. */
  folderId: folderIdSchema.nullable(),
  ...withManifest,
});

/** GET /api/ext/items query (browser extension). */
export const extItemsQuery = z.object({ type: itemTypeSchema.optional() });

/**
 * POST /api/ext/items body: a login the extension encrypted (crypto v2, id
 * generated in the extension and bound into the AAD). Logins only.
 */
export const extCreateItemInput = z
  .object({
    id: idSchema,
    type: z.literal("LOGIN"),
    ciphertext: ciphertextSchema,
    iv: ivSchema,
    ...withManifest,
  })
  .strict();

export const updateVaultItemInput = z.object({
  id: idSchema,
  ciphertext: ciphertextSchema,
  iv: ivSchema,
  ...withManifest,
});

export const itemIdInput = z.object({ id: idSchema });

/** Trash, restore or purge one item. */
export const itemWriteInput = itemIdInput.extend(withManifest);

export const toggleFavoriteInput = z.object({
  id: idSchema,
  favorite: z.boolean(),
  ...withManifest,
});

/** A 256-bit vault key wrapped with AES-GCM: 32 bytes + 16-byte tag = 64 base64 chars. */
export const wrappedVaultKeySchema = base64({ length: 64 });

/**
 * KDF for the v2 key-encryption key. New writes must use Argon2id; the bounds
 * match KDF_LIMITS in src/lib/crypto/kdf.ts, which the browser re-checks.
 */
const kdfFields = {
  kdf: z.literal("argon2id"),
  kdfParams: z
    .object({
      memoryKiB: z.number().int().min(8_192).max(1_048_576),
      iterations: z.number().int().min(1).max(10),
      parallelism: z.number().int().min(1).max(4),
      hashLength: z.literal(32),
    })
    .strict(),
};

/** The vault key wrapped under the recovery-key KEK (HKDF). */
const recoveryWrapFields = {
  recoveryWrappedKey: wrappedVaultKeySchema,
  recoveryIv: ivSchema,
};

/**
 * New vaults are crypto v2: a random vault key wrapped under the master-password
 * KEK, and again under the recovery-key KEK (recovery kit).
 */
export const setupVaultInput = z.object({
  ...recoveryWrapFields,
  ...kdfFields,
  salt: saltSchema,
  wrappedVaultKey: wrappedVaultKeySchema,
  wrapIv: ivSchema,
  verificationBlob: verificationBlobSchema,
  verificationIv: ivSchema,
});

/**
 * Most items one vault can hold. The one-time v1 → v2 upgrade re-encrypts every
 * item in a single request, and full-vault reads (export, health, palette)
 * decrypt everything in the browser, so the vault is kept to a bounded size.
 */
export const MAX_VAULT_ITEMS = 5_000;

/** One-time v1 → v2 upgrade: every item re-encrypted under the new random vault key. */
export const upgradeVaultInput = z.object({
  // The v1 verifier the client read and unlocked against.
  currentVerificationBlob: verificationBlobSchema,
  currentVerificationIv: ivSchema,
  ...kdfFields,
  newSalt: saltSchema,
  wrappedVaultKey: wrappedVaultKeySchema,
  wrapIv: ivSchema,
  newVerificationBlob: verificationBlobSchema,
  newVerificationIv: ivSchema,
  items: z
    .array(z.object({ id: idSchema, ciphertext: ciphertextSchema, iv: ivSchema }))
    .max(MAX_VAULT_ITEMS),
});

/** v2 master-password change: re-wrap the same vault key; items are untouched. */
export const changeMasterPasswordInput = z.object({
  // The wrapped key the client read and unwrapped with the current password.
  currentWrappedVaultKey: wrappedVaultKeySchema,
  currentWrapIv: ivSchema,
  ...kdfFields,
  newSalt: saltSchema,
  newWrappedVaultKey: wrappedVaultKeySchema,
  newWrapIv: ivSchema,
});

/** Create or replace the recovery kit (needs the current master-password wrap as proof). */
export const setRecoveryKeyInput = z.object({
  currentWrappedVaultKey: wrappedVaultKeySchema,
  currentWrapIv: ivSchema,
  ...recoveryWrapFields,
});

/** Forgotten master password: set a new one, proven by unwrapping with the recovery key. */
export const recoverVaultInput = z.object({
  currentRecoveryWrappedKey: wrappedVaultKeySchema,
  currentRecoveryIv: ivSchema,
  ...kdfFields,
  newSalt: saltSchema,
  newWrappedVaultKey: wrappedVaultKeySchema,
  newWrapIv: ivSchema,
});

/** Most folders one vault can hold (folder names are re-encrypted in one request on rotation). */
export const MAX_VAULT_FOLDERS = 1_000;

/**
 * Vault-key rotation: a new random vault key, with every item, folder name and
 * the sharing private key re-encrypted under it, and new master-password and
 * recovery wraps and verifier. The current wrapped key is the client's proof.
 */
export const rotateVaultKeyInput = z.object({
  ...withManifest,
  currentWrappedVaultKey: wrappedVaultKeySchema,
  currentWrapIv: ivSchema,
  newWrappedVaultKey: wrappedVaultKeySchema,
  newWrapIv: ivSchema,
  newVerificationBlob: verificationBlobSchema,
  newVerificationIv: ivSchema,
  ...recoveryWrapFields,
  items: z
    .array(z.object({ id: idSchema, ciphertext: ciphertextSchema, iv: ivSchema }))
    .max(MAX_VAULT_ITEMS),
  folders: z
    .array(
      z.object({ id: folderIdSchema, nameCiphertext: folderNameCiphertextSchema, nameIv: ivSchema })
    )
    .max(MAX_VAULT_FOLDERS),
  // Present exactly when the user has turned sharing on; the signing key exactly
  // when the user has one.
  sharingKey: z
    .object({
      wrappedPrivateKey: base64({ min: 100, max: 400 }),
      privateKeyIv: ivSchema,
      signing: z
        .object({ wrappedSigningKey: base64({ min: 100, max: 400 }), signingKeyIv: ivSchema })
        .nullable(),
    })
    .nullable(),
});

/** A 6-digit TOTP code (a space in the middle is allowed). */
export const totpCodeInput = z.object({ code: z.string().regex(/^\d{3}\s?\d{3}$/) });

/** A TOTP code or a one-time backup code ("XXXXX-XXXXX", any case/spacing). */
export const secondFactorInput = z.object({ code: z.string().trim().min(6).max(32) });

export const recordVaultExportInput = z.object({
  format: z.enum(["encrypted-json", "csv"]),
});

/** Account deletion: the user types their account email to confirm. */
export const deleteAccountInput = z.object({ email: z.string().trim().min(1).max(254) });

export const confirmAccountPasswordInput = z.object({
  password: z.string().min(1).max(256),
});

export const verifyEmailInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  token: tokenSchema,
});

// ─── Passkeys (WebAuthn) ─────────────────────────────────────────────────────
// Shape checks only; @simplewebauthn/server verifies the content.

const base64url = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+$/);

export const passkeyNameSchema = z.string().trim().min(1).max(50);

export const registrationResponseSchema = z.object({
  id: base64url(1024),
  rawId: base64url(1024),
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: base64url(8192),
    attestationObject: base64url(65_536),
    transports: z.array(z.string().max(32)).max(10).optional(),
    authenticatorData: base64url(65_536).optional(),
    publicKey: base64url(8192).optional(),
    publicKeyAlgorithm: z.number().int().optional(),
  }),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  clientExtensionResults: z.record(z.string(), z.unknown()),
});

export const authenticationResponseSchema = z.object({
  id: base64url(1024),
  rawId: base64url(1024),
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: base64url(8192),
    authenticatorData: base64url(65_536),
    signature: base64url(8192),
    userHandle: base64url(1024).optional(),
  }),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  clientExtensionResults: z.record(z.string(), z.unknown()),
});

export const finishPasskeyRegistrationInput = z.object({
  response: registrationResponseSchema,
  name: passkeyNameSchema,
});

export const passkeyIdInput = z.object({ credentialId: base64url(1024) });

export const renamePasskeyInput = z.object({
  credentialId: base64url(1024),
  name: passkeyNameSchema,
});

/** What the "passkey" Credentials provider receives from the sign-in page. */
export const passkeySignInCredentials = z.object({
  challengeId: z.string().regex(/^c[a-z0-9]{24}$/),
  /** The browser's AuthenticationResponseJSON, as a JSON string. */
  response: z.string().min(2).max(100_000),
});

// ─── Vault unlock with a passkey (WebAuthn PRF) ──────────────────────────────

/** Enrolling a passkey to unlock the vault: the vault key wrapped under its PRF KEK. */
export const enrollVaultUnlockKeyInput = z.object({
  credentialId: base64url(1024),
  wrappedKey: wrappedVaultKeySchema,
  iv: ivSchema,
  /** Proves the browser wrapped the CURRENT vault key (as for the recovery kit). */
  currentWrappedVaultKey: wrappedVaultKeySchema,
  currentWrapIv: ivSchema,
});

// ─── Read-only sharing ───────────────────────────────────────────────────────

/** Share ids are UUID v4, generated in the browser (bound into the share's AAD). */
const shareIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

/** A user id (cuid). */
export const userIdSchema = z.string().regex(/^c[a-z0-9]{24}$/);

/** ECDH P-256 public key, SPKI (91 bytes) → 124 base64 chars. The server also checks the point. */
export const sharingPublicKeySchema = base64({ length: 124 });

/** A PKCS#8 P-256 private key (~138 bytes) + 16-byte tag, encrypted under the vault key. */
const wrappedPkcs8Schema = base64({ min: 100, max: 400 });

/** A share-signing key: ECDSA P-256 public key (SPKI) and the private key under the vault key. */
export const signingKeyInput = z.object({
  signingPublicKey: sharingPublicKeySchema,
  wrappedSigningKey: wrappedPkcs8Schema,
  signingKeyIv: ivSchema,
});

/**
 * Turning sharing on: the encryption key pair (public key, private key under
 * the vault key) and the signing key pair.
 */
export const sharingKeyPairInput = z.object({
  publicKey: sharingPublicKeySchema,
  wrappedPrivateKey: wrappedPkcs8Schema,
  privateKeyIv: ivSchema,
  ...signingKeyInput.shape,
});

export const shareRecipientLookupInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
});

/** At most this many recipients per item. */
export const MAX_SHARES_PER_ITEM = 20;

export const shareItemInput = z.object({
  shareId: shareIdSchema,
  itemId: idSchema,
  recipientId: userIdSchema,
  type: itemTypeSchema,
  ciphertext: ciphertextSchema,
  iv: ivSchema,
  ephemeralPublicKey: sharingPublicKeySchema,
  /** The 256-bit item key wrapped with AES-GCM (32 + 16 bytes). */
  wrappedKey: wrappedVaultKeySchema,
  wrapIv: ivSchema,
  /** The owner's ECDSA P-256 signature (64 bytes → 88 base64 characters). */
  signature: base64({ length: 88 }),
});

export const shareIdInput = z.object({ id: shareIdSchema });

// ─── Email change (src/server/account-actions.ts) ──────────────────────────

export const emailChangeRequestInput = z.object({ newEmail: emailSchema }).strict();

/** From the confirmation link: /auth/change-email?uid=…&email=…&token=… */
export const emailChangeConfirmInput = z
  .object({ userId: userIdSchema, email: emailSchema, token: tokenSchema })
  .strict();

// ─── Operator admin page (src/server/admin-actions.ts) ──────────────────────

export const adminSetDisabledInput = z.object({ userId: userIdSchema, disabled: z.boolean() });

/** The operator test email takes no input: it always goes to the operator's own address. */
export const adminSendTestEmailInput = z.object({}).strict();

export const adminFindUserInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
});

// ─── Shared vaults (src/server/shared-vault-actions.ts; ADR 0005) ───────────

/** The shared vault key sealed for one member (sealShare) and the owner's signature. */
const sealedMemberKey = {
  ciphertext: ciphertextSchema,
  iv: ivSchema,
  ephemeralPublicKey: sharingPublicKeySchema,
  wrappedKey: wrappedVaultKeySchema,
  wrapIv: ivSchema,
  signature: base64({ length: 88 }),
};

export const MAX_SHARED_VAULT_MEMBERS = 20;
export const MAX_SHARED_VAULT_ITEMS = 1_000;

export const sharedVaultIdInput = z.object({ vaultId: shareIdSchema });

export const createSharedVaultInput = z.object({
  vaultId: shareIdSchema,
  nameCiphertext: base64({ min: 4, max: 2048 }),
  nameIv: ivSchema,
  ownerKey: z.object(sealedMemberKey),
});

export const addSharedVaultMemberInput = z.object({
  vaultId: shareIdSchema,
  userId: userIdSchema,
  role: z.enum(["EDITOR", "VIEWER"]),
  ...sealedMemberKey,
});

export const sharedVaultMemberInput = z.object({ vaultId: shareIdSchema, userId: userIdSchema });

export const setSharedVaultRoleInput = sharedVaultMemberInput.extend({
  role: z.enum(["EDITOR", "VIEWER"]),
});

export const sharedVaultItemInput = z.object({
  vaultId: shareIdSchema,
  id: shareIdSchema,
  type: itemTypeSchema,
  ciphertext: ciphertextSchema,
  iv: ivSchema,
});

export const sharedVaultItemIdInput = z.object({ vaultId: shareIdSchema, id: shareIdSchema });
