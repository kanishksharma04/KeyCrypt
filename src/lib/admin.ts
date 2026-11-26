// Operators of a KeyCrypt instance: accounts whose email is listed in
// ADMIN_EMAILS (comma-separated) may open /admin (src/server/admin-actions.ts).
// Read at request time, so the list can change without a rebuild. Pure.

type Env = Record<string, string | undefined>;

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

/** The listed addresses, lower-cased and trimmed; blanks ignored. */
export function adminEmails(env: Env = process.env): string[] {
  return (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/** Null when ADMIN_EMAILS is empty or every entry is an email address; else the reason. */
export function adminEmailsProblem(value: string): string | null {
  const bad = value
    .split(",")
    .map((e) => e.trim())
    .filter((e) => e && !EMAIL.test(e));
  return bad.length ? "must be a comma-separated list of email addresses" : null;
}

export function isAdminEmail(email: string | null | undefined, env: Env = process.env): boolean {
  if (!email) return false;
  return adminEmails(env).includes(email.trim().toLowerCase());
}
