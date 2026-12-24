// Display helpers for Settings → Recent activity (pure; no I/O).

import { TRASH_RETENTION_DAYS } from "@/lib/trash-retention";

const LABELS: Record<string, string> = {
  "auth.signin": "Signed in",
  "auth.email.change_requested": "Email change requested",
  "auth.email.changed": "Email address changed",
  "auth.signup": "Account created",
  "auth.signup.oauth": "Account created",
  "auth.reauth": "Confirmed account password",
  "auth.reauth.failed": "Wrong account password entered",
  "auth.sessions.revoked_all": "Signed out of all devices",
  "auth.totp.enabled": "Two-factor sign-in turned on",
  "auth.totp.disabled": "Two-factor sign-in turned off",
  "auth.totp.backup_code_used": "Signed in with a backup code",
  "auth.passkey.added": "Passkey added",
  "auth.passkey.removed": "Passkey removed",
  "auth.passkey.signin": "Signed in with a passkey",
  "vault.unlock_key.added": "Passkey set up to unlock the vault",
  "vault.unlock_key.removed": "Passkey no longer unlocks the vault",
  "vault.setup": "Vault created",
  "vault.upgraded": "Vault encryption upgraded",
  "vault.key.rotated": "Vault key rotated",
  "vault.shared_vault.created": "Shared vault created",
  "vault.shared_vault.member_added": "Added a member to a shared vault",
  "vault.shared_vault.member_removed": "Removed a member from a shared vault",
  "vault.shared_vault.role_changed": "Changed a member's role in a shared vault",
  "vault.shared_vault.left": "Left a shared vault",
  "vault.shared_vault.deleted": "Shared vault deleted",
  "vault.shared_vault.item_created": "Item added to a shared vault",
  "vault.shared_vault.item_deleted": "Item deleted from a shared vault",
  "admin.user.disabled": "Disabled an account (operator)",
  "admin.user.enabled": "Re-enabled an account (operator)",
  "admin.email.test": "Sent a test email (operator)",
  "vault.master_password.changed": "Master password changed",
  "vault.item.create": "Item created",
  "vault.item.delete": "Item deleted",
  "vault.item.trash": "Item moved to Trash",
  "vault.item.restore": "Item restored from Trash",
  "vault.item.purge": "Item deleted forever",
  "vault.items.imported": "Items imported",
  "vault.export": "Vault exported",
  "vault.recovery.created": "Recovery key created",
  "vault.recovery.used": "Recovery key used",
  "vault.sharing.enabled": "Sharing turned on",
  "vault.sharing.signing_key_added": "Share-signing key added",
  "vault.share.created": "Item shared",
  "vault.share.revoked": "Stopped sharing an item",
  "vault.share.removed": "Removed an item shared with you",
};

const ITEM_TYPES: Record<string, string> = {
  LOGIN: "login",
  SECURE_NOTE: "secure note",
  API_KEY: "API key",
  WIFI_PASSWORD: "Wi-Fi password",
  OTP_SECRET: "authenticator",
  SSH_KEY: "SSH key",
  PAYMENT_CARD: "payment card",
  IDENTITY: "identity",
};

const EXPORT_FORMATS: Record<string, string> = {
  "encrypted-json": "encrypted file",
  csv: "unencrypted CSV",
};

/** A human-readable label for an audit action (with safe metadata details). */
export function activityLabel(action: string, metadata?: unknown): string {
  const base = LABELS[action] ?? action;
  const m = (metadata ?? {}) as Record<string, unknown>;
  if (action === "admin.email.test" && m.delivered === false) return "Test email failed (operator)";
  if (
    (action === "vault.item.create" ||
      action === "vault.share.created" ||
      action === "vault.share.revoked") &&
    typeof m.type === "string" &&
    ITEM_TYPES[m.type]
  ) {
    return `${base} (${ITEM_TYPES[m.type]})`;
  }
  if (action === "vault.item.purge" && m.expired === true && typeof m.count === "number") {
    return `${m.count === 1 ? "1 item" : `${m.count} items`} deleted from Trash after ${TRASH_RETENTION_DAYS} days`;
  }
  if (action === "vault.items.imported" && typeof m.count === "number") {
    return `${base} (${m.count})`;
  }
  if (action === "vault.export" && typeof m.format === "string" && EXPORT_FORMATS[m.format]) {
    return `${base} (${EXPORT_FORMATS[m.format]})`;
  }
  return base;
}

/** "Chrome on macOS" from a user-agent string; null if there is none. */
export function describeBrowser(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  const ua = userAgent;

  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\/|FxiOS\//.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua) && /Version\//.test(ua)
            ? "Safari"
            : null;

  const os = /iPhone|iPad|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macOS"
          : /CrOS/.test(ua)
            ? "ChromeOS"
            : /Linux/.test(ua)
              ? "Linux"
              : null;

  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? "Unknown browser";
}
