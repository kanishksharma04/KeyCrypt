// How long activity-log entries are kept: AUDIT_RETENTION_DAYS, a whole number
// of days from 7 to 365, default 180. Read per call, like the operator
// settings. src/lib/env.ts and src/lib/env-check.mjs reject a malformed value at
// start-up, so auditRetentionDays() only throws if that check was bypassed.
//
// Kept apart from src/lib/audit.ts (which needs the database and request
// headers) so pages can show the period without importing either.

export const AUDIT_RETENTION_DEFAULT_DAYS = 180;
export const AUDIT_RETENTION_MIN_DAYS = 7;
export const AUDIT_RETENTION_MAX_DAYS = 365;

/** The number of days, or null when the value isn't a whole number from 7 to 365. */
export function parseAuditRetentionDays(value: string): number | null {
  if (!/^\d{1,3}$/.test(value)) return null;
  const days = Number(value);
  return days >= AUDIT_RETENTION_MIN_DAYS && days <= AUDIT_RETENTION_MAX_DAYS ? days : null;
}

/** Days activity-log entries are kept on this instance. An unset or empty value means the default. */
export function auditRetentionDays(
  raw: string | undefined = process.env.AUDIT_RETENTION_DAYS
): number {
  if (raw === undefined || raw === "") return AUDIT_RETENTION_DEFAULT_DAYS;
  const days = parseAuditRetentionDays(raw);
  if (days === null) {
    throw new Error(
      `AUDIT_RETENTION_DAYS must be a whole number of days from ${AUDIT_RETENTION_MIN_DAYS} to ${AUDIT_RETENTION_MAX_DAYS}`
    );
  }
  return days;
}
