import { z } from "zod";
import { parseTotpInput } from "@/lib/crypto";

const masterPasswordRules = z
  .string()
  .min(12, "At least 12 characters")
  .max(128, "Maximum 128 characters")
  .regex(/[A-Z]/, "Must include an uppercase letter")
  .regex(/[0-9]/, "Must include a number")
  .regex(/[^a-zA-Z0-9]/, "Must include a special character");

export const masterPasswordSchema = z
  .object({
    masterPassword: masterPasswordRules,
    confirmPassword: z.string(),
  })
  .refine((d) => d.masterPassword === d.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

// Unlock only validates presence — correctness is determined by crypto verification.
export const unlockSchema = z.object({
  masterPassword: z.string().min(1, "Required"),
});

export const changeMasterPasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: masterPasswordRules,
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });
export type ChangeMasterPasswordInput = z.infer<typeof changeMasterPasswordSchema>;

// Password that protects an encrypted export file (never sent anywhere).
export const exportPasswordSchema = z
  .object({
    exportPassword: z.string().min(12, "At least 12 characters").max(128, "Maximum 128 characters"),
    confirmExportPassword: z.string(),
  })
  .refine((d) => d.exportPassword === d.confirmExportPassword, {
    message: "Passwords do not match",
    path: ["confirmExportPassword"],
  });
export type ExportPasswordInput = z.infer<typeof exportPasswordSchema>;

export type MasterPasswordInput = z.infer<typeof masterPasswordSchema>;
export type UnlockInput = z.infer<typeof unlockSchema>;

// ─── Vault item schemas ────────────────────────────────────────────────────────

/** An authenticator key: a base32 secret or an otpauth://totp/ link. */
const totpInputSchema = z
  .string()
  .max(2048, "Max 2048 characters")
  .refine(
    (v) => {
      try {
        parseTotpInput(v);
        return true;
      } catch {
        return false;
      }
    },
    { message: "Enter a base32 key or an otpauth:// link" }
  );

export const loginItemSchema = z.object({
  name: z.string().min(1, "Name is required").max(100, "Max 100 characters"),
  username: z.string().max(256, "Max 256 characters"),
  password: z.string().max(4096, "Max 4096 characters"),
  url: z.string().max(2048, "Max 2048 characters"),
  notes: z.string().max(10_000, "Max 10,000 characters"),
  /** Optional; empty means no authenticator key. */
  totp: z.union([z.literal(""), totpInputSchema]).optional(),
});
export type LoginItemInput = z.infer<typeof loginItemSchema>;

export const secureNoteSchema = z.object({
  name: z.string().min(1, "Name is required").max(100, "Max 100 characters"),
  content: z.string().max(100_000, "Max 100,000 characters"),
});
export type SecureNoteInput = z.infer<typeof secureNoteSchema>;

export const apiKeySchema = z.object({
  name: z.string().min(1, "Name is required").max(100, "Max 100 characters"),
  key: z.string().max(8192, "Max 8,192 characters"),
  description: z.string().max(2048, "Max 2,048 characters"),
  notes: z.string().max(10_000, "Max 10,000 characters"),
});
export type ApiKeyInput = z.infer<typeof apiKeySchema>;

export const WIFI_SECURITY_TYPES = ["WPA2", "WPA3", "WEP", "Open"] as const;
export type WifiSecurityType = (typeof WIFI_SECURITY_TYPES)[number];

export const wifiPasswordSchema = z.object({
  name: z.string().min(1, "Name is required").max(100, "Max 100 characters"),
  ssid: z.string().max(64, "Max 64 characters"),
  password: z.string().max(64, "Max 64 characters"),
  securityType: z.enum(WIFI_SECURITY_TYPES),
  notes: z.string().max(10_000, "Max 10,000 characters"),
});
export type WifiPasswordInput = z.infer<typeof wifiPasswordSchema>;

export const otpSecretSchema = z.object({
  name: z.string().min(1, "Name is required").max(100, "Max 100 characters"),
  /** Base32 key or otpauth:// link (normalised to the parameters on save). */
  secret: totpInputSchema,
  issuer: z.string().max(100, "Max 100 characters"),
  account: z.string().max(256, "Max 256 characters"),
  notes: z.string().max(10_000, "Max 10,000 characters"),
});
export type OtpSecretInput = z.infer<typeof otpSecretSchema>;

const notesField = z.string().max(10_000, "Max 10,000 characters");
const itemName = z.string().min(1, "Name is required").max(100, "Max 100 characters");

export const sshKeySchema = z.object({
  name: itemName,
  privateKey: z.string().max(20_000, "Max 20,000 characters"),
  publicKey: z.string().max(10_000, "Max 10,000 characters"),
  passphrase: z.string().max(1024, "Max 1,024 characters"),
  notes: notesField,
});
export type SshKeyInput = z.infer<typeof sshKeySchema>;

export const paymentCardSchema = z.object({
  name: itemName,
  cardholder: z.string().max(100, "Max 100 characters"),
  number: z
    .string()
    .max(30, "Max 30 characters")
    .regex(/^[\d\s-]*$/, "Digits only"),
  /** "MM/YY" (other spellings are normalised before validation), or empty. */
  expiry: z.union([z.literal(""), z.string().regex(/^(0[1-9]|1[0-2])\/\d{2}$/, "Use MM/YY")]),
  cvv: z.string().max(4, "Max 4 digits").regex(/^\d*$/, "Digits only"),
  notes: notesField,
});
export type PaymentCardInput = z.infer<typeof paymentCardSchema>;

export const identitySchema = z.object({
  name: itemName,
  fullName: z.string().max(200, "Max 200 characters"),
  email: z.string().max(254, "Max 254 characters"),
  phone: z.string().max(50, "Max 50 characters"),
  address1: z.string().max(200, "Max 200 characters"),
  address2: z.string().max(200, "Max 200 characters"),
  city: z.string().max(100, "Max 100 characters"),
  region: z.string().max(100, "Max 100 characters"),
  postalCode: z.string().max(20, "Max 20 characters"),
  country: z.string().max(100, "Max 100 characters"),
  notes: notesField,
});
export type IdentityInput = z.infer<typeof identitySchema>;
