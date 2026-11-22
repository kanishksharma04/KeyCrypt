// Dashboard reminders (pure, so they can be tested without a browser):
// - save a recovery key, until the user has one and confirmed saving it;
// - keep an encrypted export, if there hasn't been one in EXPORT_REMINDER_DAYS,
//   unless the reminder was dismissed in the last EXPORT_REMINDER_DAYS.

export const EXPORT_REMINDER_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/** localStorage key for the user's "dismiss export reminder" time (ms since the epoch). */
export function exportReminderDismissKey(userId: string): string {
  return `keycrypt.exportReminderDismissedAt.${userId}`;
}

export function showRecoveryReminder(recoveryKit: "ok" | "missing" | "unconfirmed"): boolean {
  return recoveryKit !== "ok";
}

function within(then: number, now: number, days: number): boolean {
  return Number.isFinite(then) && then <= now && now - then < days * DAY_MS;
}

/**
 * Whether to remind the user to download an encrypted export. `lastExportAt`
 * is an ISO time or null; `dismissedAt` is what localStorage holds (or null).
 */
export function showExportReminder({
  lastExportAt,
  dismissedAt,
  now = Date.now(),
}: {
  lastExportAt: string | null;
  dismissedAt: string | null;
  now?: number;
}): boolean {
  if (lastExportAt && within(Date.parse(lastExportAt), now, EXPORT_REMINDER_DAYS)) return false;
  if (dismissedAt && within(Number(dismissedAt), now, EXPORT_REMINDER_DAYS)) return false;
  return true;
}
