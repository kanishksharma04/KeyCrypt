"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { requireRecentReauth } from "@/lib/reauth";
import {
  TEST_EMAIL_FAILED,
  TEST_EMAIL_NOT_CONFIGURED,
  TEST_EMAIL_TOO_MANY,
} from "@/lib/action-errors";
import { isAdminEmail } from "@/lib/admin";
import { CRON_RUN_ACTION } from "@/lib/cron-auth";
import { configHealth, type HealthCheck } from "@/lib/config-health";
import { signupMode, type SignupMode } from "@/lib/signups";
import { byEmail } from "@/lib/user-email";
import { emailDeliveryAvailable, sendTestEmail } from "@/lib/email";
import { rateLimiters } from "@/lib/rate-limit";
import {
  INVALID_INPUT,
  adminFindUserInput,
  adminSendTestEmailInput,
  adminSetDisabledInput,
} from "@/schemas/server";

// Operator page (/admin). Only accounts listed in ADMIN_EMAILS, and only after a
// recent account-password confirmation. It shows and changes account records:
// never vault data (no items, folders, keys, shares or anyone's activity log).
// Every change is recorded in the operator's own activity log.

const NOT_FOUND = "Not found";

type AdminCheck = { ok: true; userId: string; email: string } | { ok: false; error: string };

/**
 * The session user, if they are an operator and confirmed their password
 * recently. Non-operators get "Not found", so the page reveals nothing.
 */
async function requireAdmin(): Promise<AdminCheck> {
  const session = await auth();
  if (!session) return { ok: false, error: "Not authenticated" };
  // The current email from the database, not the session's copy.
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, email: true, disabledAt: true },
  });
  if (!user || user.disabledAt || !isAdminEmail(user.email)) return { ok: false, error: NOT_FOUND };
  const reauth = await requireRecentReauth(user.id);
  if (!reauth.ok) return { ok: false, error: reauth.error };
  return { ok: true, userId: user.id, email: user.email };
}

/** Whether the session user is an operator (to show the link in Settings). No re-auth needed. */
export async function isAdminAction(): Promise<boolean> {
  const session = await auth();
  if (!session) return false;
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { email: true, disabledAt: true },
  });
  return !!user && !user.disabledAt && isAdminEmail(user.email);
}

export interface AdminUserRow {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
  verified: boolean;
  disabledAt: string | null;
  hasVault: boolean;
  isAdmin: boolean;
}

export interface AdminOverview {
  userCount: number;
  disabledCount: number;
  newLast7Days: number;
  recentSignups: AdminUserRow[];
  signups: { mode: SignupMode; inviteCodeSet: boolean };
  health: HealthCheck[];
  lastCronRun: string | null;
}

const USER_FIELDS = {
  id: true,
  email: true,
  name: true,
  createdAt: true,
  emailVerified: true,
  disabledAt: true,
  vaultMeta: { select: { id: true } },
} as const;

function toRow(u: {
  id: string;
  email: string;
  name: string | null;
  createdAt: Date;
  emailVerified: Date | null;
  disabledAt: Date | null;
  vaultMeta: { id: string } | null;
}): AdminUserRow {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    createdAt: u.createdAt.toISOString(),
    verified: !!u.emailVerified,
    disabledAt: u.disabledAt?.toISOString() ?? null,
    hasVault: !!u.vaultMeta,
    isAdmin: isAdminEmail(u.email),
  };
}

/** Accounts and instance health. */
export async function getAdminOverviewAction(): Promise<AdminOverview | { error: string }> {
  const admin = await requireAdmin();
  if (!admin.ok) return { error: admin.error };

  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [userCount, disabledCount, newLast7Days, recent, lastCron] = await Promise.all([
    db.user.count(),
    db.user.count({ where: { disabledAt: { not: null } } }),
    db.user.count({ where: { createdAt: { gte: weekAgo } } }),
    db.user.findMany({ select: USER_FIELDS, orderBy: { createdAt: "desc" }, take: 20 }),
    db.auditLog.findFirst({
      where: { userId: null, action: CRON_RUN_ACTION },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);
  return {
    userCount,
    disabledCount,
    newLast7Days,
    recentSignups: recent.map(toRow),
    signups: {
      mode: signupMode(),
      inviteCodeSet: (process.env.SIGNUP_INVITE_CODE ?? "").length >= 12,
    },
    health: configHealth(),
    lastCronRun: lastCron?.createdAt.toISOString() ?? null,
  };
}

/** Look up one account by email (exact match). */
export async function adminFindUserAction(input: {
  email: string;
}): Promise<{ user: AdminUserRow | null } | { error: string }> {
  const parsed = adminFindUserInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const admin = await requireAdmin();
  if (!admin.ok) return { error: admin.error };

  const user = await db.user.findFirst({ ...byEmail(parsed.data.email), select: USER_FIELDS });
  return { user: user ? toRow(user) : null };
}

/**
 * Disable or re-enable an account. Disabling refuses sign-in and ends every
 * session (tokenVersion). The vault is untouched. Not your own account.
 */
export async function adminSetUserDisabledAction(input: {
  userId: string;
  disabled: boolean;
}): Promise<{ error?: string }> {
  const parsed = adminSetDisabledInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const admin = await requireAdmin();
  if (!admin.ok) return { error: admin.error };
  const { userId, disabled } = parsed.data;
  if (userId === admin.userId) return { error: "You can't disable your own account here." };

  // Scoped to the one target account, and only if the state changes.
  const { count } = await db.user.updateMany({
    where: { id: userId, disabledAt: disabled ? null : { not: null } },
    data: disabled
      ? { disabledAt: new Date(), tokenVersion: { increment: 1 } }
      : { disabledAt: null },
  });
  if (count === 0) {
    const exists = await db.user.count({ where: { id: userId } });
    return { error: exists ? (disabled ? "Already disabled." : "Not disabled.") : NOT_FOUND };
  }

  await logAudit(admin.userId, disabled ? "admin.user.disabled" : "admin.user.enabled", {
    target: userId,
  });
  return {};
}

/** A nodemailer error code such as "EAUTH" or "ECONNECTION", or null. Never the message. */
function mailErrorCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z_]{2,20}$/.test(code) ? code : null;
}

/**
 * Send a fixed test message to the signed-in operator's own address, to check
 * the SMTP settings. The answer is success or a generic error: SMTP hosts,
 * users and server replies never reach the browser. The server log gets the
 * error code only. Recorded as admin.email.test (with whether it was delivered).
 */
export async function adminSendTestEmailAction(
  input: Record<string, never> = {}
): Promise<{ success: true } | { error: string }> {
  const parsed = adminSendTestEmailInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };
  const admin = await requireAdmin();
  if (!admin.ok) return { error: admin.error };
  if (!emailDeliveryAvailable()) return { error: TEST_EMAIL_NOT_CONFIGURED };
  if (await rateLimiters.adminTestEmail(admin.userId)) return { error: TEST_EMAIL_TOO_MANY };

  let delivered = false;
  try {
    await sendTestEmail(admin.email);
    delivered = true;
  } catch (error) {
    const code = mailErrorCode(error);
    console.error(`[admin] Test email failed${code ? ` (${code})` : ""}.`);
  }

  await logAudit(admin.userId, "admin.email.test", { delivered });
  return delivered ? { success: true } : { error: TEST_EMAIL_FAILED };
}
