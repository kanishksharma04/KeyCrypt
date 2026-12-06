/**
 * A nodemailer error code such as "EAUTH" or "ECONNECTION", or null. Never the
 * message, which can contain the SMTP host, user or recipient address.
 */
export function mailErrorCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z_]{2,20}$/.test(code) ? code : null;
}
