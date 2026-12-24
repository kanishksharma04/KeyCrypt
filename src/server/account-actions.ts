"use server";

import { Prisma } from "@/generated/prisma/client";
import { auth, signOut } from "@/lib/auth";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { requireRecentReauth } from "@/lib/reauth";
import { EMAIL_CHANGE_LINK_INVALID, EMAIL_CHANGE_SENT } from "@/lib/action-errors";
import { rateLimiters } from "@/lib/rate-limit";
import { consumeToken, generateToken, tokensFor } from "@/lib/tokens";
import { byEmail } from "@/lib/user-email";
import {
  emailDeliveryAvailable,
  sendEmailChangeConfirmation,
  sendEmailChangeNotice,
  sendEmailTakenNotice,
} from "@/lib/email";
import {
  INVALID_INPUT,
  deleteAccountInput,
  emailChangeConfirmInput,
  emailChangeRequestInput,
} from "@/schemas/server";

// ─── Delete account ───────────────────────────────────────────────────────────
// Permanently deletes the user and everything tied to them:
//   - User row → cascades to VaultMeta, VaultItem, Account, Session, Authenticator
//   - AuditLog rows (the relation is SetNull, so they are deleted explicitly)
//   - pending email-verification / password-reset tokens for the address
// Other devices lose their session at the next version check (the user no
// longer exists, src/lib/session-version.ts); this browser is signed out now.

const EMAIL_MISMATCH = "That doesn't match your account email.";

export async function deleteAccountAction(input: { email: string }): Promise<{ error?: string }> {
  const parsed = deleteAccountInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  const reauth = await requireRecentReauth(userId);
  if (!reauth.ok) return { error: reauth.error };

  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return { error: "Not authenticated" };
  if (parsed.data.email.toLowerCase() !== user.email.toLowerCase()) {
    return { error: EMAIL_MISMATCH };
  }

  await db.$transaction([
    db.auditLog.deleteMany({ where: { userId } }),
    db.verificationToken.deleteMany({
      where: {
        OR: [
          tokensFor("verify", user.email),
          tokensFor("reset", user.email),
          pendingEmailChanges(userId),
        ],
      },
    }),
    db.user.delete({ where: { id: userId } }),
  ]);

  // Clears this browser's session cookie and redirects (throws NEXT_REDIRECT).
  await signOut({ redirectTo: "/auth/signin?deleted=1" });
  return {};
}

// ─── Changing the email address ──────────────────────────────────────────────
//
// 1. requestEmailChangeAction (signed in, recent account-password confirmation,
//    rate limited): a 1-hour, single-use link goes to the NEW address
//    (VerificationToken "change-email:<userId>:<newEmail>") and a notice to the
//    current one. If the new address already has an account, that address gets
//    a short notice instead of a link; the answer here is the same either way.
// 2. confirmEmailChangeAction (from the link, signed in or not): the token
//    proves control of the new address. The email changes, is marked verified,
//    and tokenVersion goes up, so every session ends.

/** Every pending email-change token of one user. */
function pendingEmailChanges(userId: string) {
  return { identifier: { startsWith: `change-email:${userId}:` } };
}

export async function requestEmailChangeAction(input: {
  newEmail: string;
}): Promise<{ error?: string; message?: string }> {
  const parsed = emailChangeRequestInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  const reauth = await requireRecentReauth(userId);
  if (!reauth.ok) return { error: reauth.error };

  if (!emailDeliveryAvailable()) {
    return { error: "This KeyCrypt server can't send email, so the address can't be changed." };
  }
  if (await rateLimiters.emailChange(userId)) {
    return { error: "Too many requests. Try again in an hour." };
  }

  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return { error: "Not authenticated" };
  const newEmail = parsed.data.newEmail;
  if (newEmail === user.email.toLowerCase()) {
    return { error: "That's already your email address." };
  }

  // Only the newest request counts.
  await db.verificationToken.deleteMany({ where: pendingEmailChanges(userId) });

  const taken = await db.user.findFirst({ ...byEmail(newEmail), select: { id: true } });
  try {
    if (taken) {
      await sendEmailTakenNotice(newEmail);
    } else {
      const token = await generateToken("change-email", `${userId}:${newEmail}`);
      await sendEmailChangeConfirmation(newEmail, userId, token);
    }
    await sendEmailChangeNotice(user.email, newEmail);
  } catch {
    return { error: "The email couldn't be sent. Try again later." };
  }

  await logAudit(userId, "auth.email.change_requested");
  return { message: EMAIL_CHANGE_SENT };
}

export async function confirmEmailChangeAction(input: {
  userId: string;
  email: string;
  token: string;
}): Promise<{ error?: string; email?: string }> {
  const parsed = emailChangeConfirmInput.safeParse(input);
  if (!parsed.success) return { error: EMAIL_CHANGE_LINK_INVALID };
  const { userId, email, token } = parsed.data;

  // The token is the authorization: it was sent only to the new address.
  if (!(await consumeToken("change-email", `${userId}:${email}`, token))) {
    return { error: EMAIL_CHANGE_LINK_INVALID };
  }

  try {
    await db.$transaction(async (tx) => {
      const taken = await tx.user.findFirst({
        where: { ...byEmail(email).where, NOT: { id: userId } },
        select: { id: true },
      });
      if (taken) throw new EmailTakenError();
      await tx.user.update({
        where: { id: userId },
        data: { email, emailVerified: new Date(), tokenVersion: { increment: 1 } },
      });
      await tx.verificationToken.deleteMany({ where: pendingEmailChanges(userId) });
    });
  } catch (err) {
    if (
      err instanceof EmailTakenError ||
      (err instanceof Prisma.PrismaClientKnownRequestError &&
        (err.code === "P2002" || err.code === "P2025"))
    ) {
      return { error: EMAIL_CHANGE_LINK_INVALID };
    }
    throw err;
  }

  await logAudit(userId, "auth.email.changed");
  // tokenVersion ends every session within a minute; end this browser's now
  // (harmless when the link was opened where nobody is signed in).
  await signOut({ redirect: false });
  return { email };
}

class EmailTakenError extends Error {}
