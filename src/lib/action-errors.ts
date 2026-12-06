// Error messages that server actions return and client code matches on.
// Kept in a dependency-free module so client components can import them
// ("use server" files may only export async functions).

/** A destructive action needs a fresh account-password confirmation (src/lib/reauth.ts). */
export const REAUTH_REQUIRED_ERROR = "Please confirm your account password to continue.";

/** The vault's items or verifier changed while a master-password change was in flight. */
export const VAULT_CHANGED_ERROR = "Your vault changed during the update. Please try again.";

/** Email change (src/server/account-actions.ts). */
export const EMAIL_CHANGE_SENT =
  "Check your new address for a confirmation link. It expires in 1 hour.";
export const EMAIL_CHANGE_LINK_INVALID =
  "This link is invalid, expired or already used. Ask for a new one in Settings.";

// Operator test email (adminSendTestEmailAction): generic on purpose, never SMTP details.
export const TEST_EMAIL_NOT_CONFIGURED = "Email delivery isn't configured on this server.";
export const TEST_EMAIL_FAILED =
  "The test email couldn't be sent. Check the SMTP settings and the server log.";
export const TEST_EMAIL_TOO_MANY = "Too many test emails. Try again in an hour.";

/** Password reset on a server that can't send email (forgotPasswordAction, /auth/forgot-password). */
export const PASSWORD_RESET_UNAVAILABLE =
  "This KeyCrypt server can't send email, so account passwords can't be reset here. Ask the person who runs it for help.";
